import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { HttpRequest } from "../common/http.types.js";
import { hasWorkspacePermission, requireWorkspaceModule, requireWorkspacePermission } from "../auth/workspace-permissions.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ensureTaskStages } from "./task-stages.js";

const statuses = ["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
const priorities = ["LOW", "NORMAL", "HIGH"] as const;
const frequencies = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
const relatedTypes = ["LEAD", "CONTACT", "COMPANY", "DEAL"] as const;
const nonFieldWorkTaskFilter: Prisma.TaskWhereInput = {
  OR: [
    { category: null },
    { category: { notIn: ["DEMO", "FIELD_VISIT", "LEAD_VERIFICATION", "CUSTOMER_MEETING"] } },
  ],
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
@Controller("tasks")
export class TasksController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Req() request: HttpRequest,
    @Query("q") query?: string,
    @Query("status") statusValue?: string,
    @Query("projectId") projectIdValue?: string,
    @Query("assignedToUserId") assignedToUserIdValue?: string,
  ) {
    this.requirePermission(request, "view");
    const { organizationId, userId } = this.context(request);
    if (query && query.length > 120) throw this.invalid("q must be at most 120 characters");
    const status = statusValue ? this.enumValue(statusValue, statuses, "status") : undefined;
    const projectId = projectIdValue ? this.uuid(projectIdValue, "projectId") : undefined;
    const assignedToUserId = assignedToUserIdValue ? this.uuid(assignedToUserIdValue, "assignedToUserId") : undefined;
    const search = query?.trim();
    const tasks = await this.prisma.task.findMany({
      where: {
        organizationId,
        archivedAt: null,
        ...(status ? { status } : {}),
        ...(projectId ? { projectId } : {}),
        ...(assignedToUserId ? { assignedToUserId } : {}),
        AND: [
          ...(request.organizationRole === "sales_rep" ? [{ OR: [{ assignedToUserId: userId }, { createdByUserId: userId }] }] : []),
          ...(search ? [{ OR: [{ title: { contains: search, mode: "insensitive" as const } }, { description: { contains: search, mode: "insensitive" as const } }] }] : []),
        ],
      },
      orderBy: [{ stage: { position: "asc" } }, { dueAt: "asc" }, { createdAt: "desc" }],
      include: this.taskInclude(),
      take: 500,
    });
    const visibleTasks = request.workspacePermissions && !hasWorkspacePermission(request, "field_work.view")
      ? tasks.filter((task) => !this.isFieldWorkCategory(task.category))
      : tasks;
    return { data: visibleTasks.map((task) => this.present(task)) };
  }

  @Get("summary")
  async summary(@Req() request: HttpRequest) {
    this.requirePermission(request, "view");
    const { organizationId, userId } = this.context(request);
    const where = {
      organizationId,
      archivedAt: null,
      ...(request.organizationRole === "sales_rep" ? { OR: [{ assignedToUserId: userId }, { createdByUserId: userId }] } : {}),
      ...(request.workspacePermissions && !hasWorkspacePermission(request, "field_work.view")
        ? { AND: [nonFieldWorkTaskFilter] }
        : {}),
    };
    const now = new Date();
    const [total, open, inProgress, completed, overdue] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.count({ where: { ...where, status: "OPEN" } }),
      this.prisma.task.count({ where: { ...where, status: "IN_PROGRESS" } }),
      this.prisma.task.count({ where: { ...where, status: "COMPLETED" } }),
      this.prisma.task.count({ where: { ...where, status: { in: ["OPEN", "IN_PROGRESS"] }, dueAt: { lt: now } } }),
    ]);
    return { data: { total, open, inProgress, completed, overdue } };
  }

  @Get("stages")
  async stages(@Req() request: HttpRequest) {
    this.requirePermission(request, "view");
    const { organizationId } = this.context(request);
    return { data: await this.ensureStages(organizationId) };
  }

  @Post("stages")
  async createStage(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId } = this.context(request);
    const name = this.requiredText(body?.name, "name", 48);
    const position = this.integer(body?.position, 0, 100, "position", 0);
    const status = body?.status === undefined ? "OPEN" : this.enumValue(body.status, statuses, "status");
    const color = this.optionalText(body?.color, "color", 16) ?? "#6366f1";
    const stage = await this.prisma.taskStage.create({
      data: { organizationId, name, position, status, color },
    });
    return { data: stage };
  }

  @Patch("stages/:id")
  async updateStage(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId } = this.context(request);
    const patch = {
      ...("name" in (body ?? {}) ? { name: this.requiredText(body.name, "name", 48) } : {}),
      ...("position" in (body ?? {}) ? { position: this.integer(body.position, 0, 100, "position") } : {}),
      ...("status" in (body ?? {}) ? { status: this.enumValue(body.status, statuses, "status") } : {}),
      ...("color" in (body ?? {}) ? { color: this.requiredText(body.color, "color", 16) } : {}),
    };
    if (!Object.keys(patch).length) throw this.invalid("Provide at least one stage field");
    const result = await this.prisma.taskStage.updateMany({ where: { id: this.uuid(id, "id"), organizationId, archivedAt: null }, data: patch });
    if (!result.count) throw this.notFound("Task stage not found");
    return { data: await this.prisma.taskStage.findFirstOrThrow({ where: { id, organizationId } }) };
  }

  @Get("projects")
  async projects(@Req() request: HttpRequest) {
    this.requirePermission(request, "view");
    const { organizationId } = this.context(request);
    const projects = await this.prisma.taskProject.findMany({
      where: { organizationId, archivedAt: null },
      orderBy: [{ name: "asc" }],
      include: { _count: { select: { tasks: { where: { archivedAt: null } } } } },
    });
    return { data: projects.map(({ _count, ...project }) => ({ ...project, taskCount: _count.tasks })) };
  }

  @Post("projects")
  async createProject(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "create");
    const { organizationId, userId } = this.context(request);
    const project = await this.prisma.taskProject.create({
      data: {
        organizationId,
        createdByUserId: userId,
        name: this.requiredText(body?.name, "name", 120),
        description: this.optionalText(body?.description, "description", 4000),
        color: this.optionalText(body?.color, "color", 16) ?? "#6366f1",
      },
    });
    return { data: project };
  }

  @Get("templates")
  async templates(@Req() request: HttpRequest) {
    this.requirePermission(request, "view");
    const { organizationId } = this.context(request);
    return { data: await this.prisma.taskTemplate.findMany({ where: { organizationId, archivedAt: null }, orderBy: { name: "asc" } }) };
  }

  @Post("templates")
  async createTemplate(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "create");
    const { organizationId, userId } = this.context(request);
    const checklistItems = this.stringArray(body?.checklistItems, "checklistItems", 50, 240);
    const template = await this.prisma.taskTemplate.create({
      data: {
        organizationId,
        createdByUserId: userId,
        name: this.requiredText(body?.name, "name", 120),
        title: this.requiredText(body?.title, "title", 160),
        description: this.optionalText(body?.description, "description", 4000),
        priority: body?.priority === undefined ? "NORMAL" : this.enumValue(body.priority, priorities, "priority"),
        checklistItems,
      },
    });
    return { data: template };
  }

  @Post("templates/:id/apply")
  async applyTemplate(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "create");
    const { organizationId, userId } = this.context(request);
    this.requireAssigneePermission(request, body?.assignedToUserId, userId);
    const template = await this.prisma.taskTemplate.findFirst({ where: { id: this.uuid(id, "id"), organizationId, archivedAt: null } });
    if (!template) throw this.notFound("Task template not found");
    const created = await this.createTaskRecord(organizationId, userId, {
      ...body,
      title: body?.title ?? template.title,
      description: body?.description ?? template.description,
      priority: body?.priority ?? template.priority,
    }, template.checklistItems);
    return { data: this.present(created) };
  }

  @Post()
  async create(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "create");
    const { organizationId, userId } = this.context(request);
    this.requireAssigneePermission(request, body?.assignedToUserId, userId);
    this.requireCategoryPermission(request, body?.category);
    const created = await this.createTaskRecord(organizationId, userId, body, this.stringArray(body?.checklistItems, "checklistItems", 50, 240));
    return { data: this.present(created) };
  }

  @Get(":id")
  async get(@Req() request: HttpRequest, @Param("id") id: string) {
    this.requirePermission(request, "view");
    const task = await this.findTask(request, id, "update");
    return { data: this.present(task) };
  }

  @Patch(":id")
  async update(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId, userId } = this.context(request);
    const task = await this.findTask(request, id, "archive");
    if ("assignedToUserId" in (body ?? {}) && body.assignedToUserId !== task.assignedToUserId) {
      requireWorkspacePermission(request, "tasks.assign");
    }
    const patch: Record<string, unknown> = {};
    if ("title" in (body ?? {})) patch.title = this.requiredText(body.title, "title", 160);
    if ("description" in (body ?? {})) patch.description = this.optionalText(body.description, "description", 10000);
    if ("priority" in (body ?? {})) patch.priority = this.enumValue(body.priority, priorities, "priority");
    if ("dueAt" in (body ?? {})) patch.dueAt = this.dateValue(body.dueAt, "dueAt");
    if ("projectId" in (body ?? {})) patch.projectId = await this.projectId(organizationId, body.projectId);
    if ("assignedToUserId" in (body ?? {})) patch.assignedToUserId = await this.assigneeId(organizationId, userId, body.assignedToUserId);
    if ("stageId" in (body ?? {})) {
      const stageId = this.uuid(body.stageId, "stageId");
      const stage = await this.prisma.taskStage.findFirst({ where: { id: stageId, organizationId, archivedAt: null } });
      if (!stage) throw this.invalid("stageId must identify an active stage in this workspace");
      patch.stageId = stage.id;
      patch.status = stage.status;
      patch.completedAt = stage.status === "COMPLETED" ? task.completedAt ?? new Date() : null;
    } else if ("status" in (body ?? {})) {
      const status = this.enumValue(body.status, statuses, "status");
      const stage = await this.prisma.taskStage.findFirst({ where: { organizationId, status, archivedAt: null }, orderBy: { position: "asc" } });
      if (!stage) throw this.invalid("No active stage exists for this status");
      patch.status = status;
      patch.stageId = stage.id;
      patch.completedAt = status === "COMPLETED" ? task.completedAt ?? new Date() : null;
    }
    if (!Object.keys(patch).length) throw this.invalid("Provide at least one editable task field");
    const statusChanged = patch.status !== undefined && patch.status !== task.status;
    if (statusChanged && patch.status === "COMPLETED") await this.assertDependenciesComplete(organizationId, task.id);

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.task.updateMany({ where: { id: task.id, organizationId, archivedAt: null }, data: patch });
      if (!result.count) throw this.notFound("Task not found");
      await tx.taskHistory.createMany({
        data: [
          ...(statusChanged ? [{ organizationId, taskId: task.id, actorUserId: userId, action: "status_changed", fromValue: task.status.toLowerCase(), toValue: String(patch.status).toLowerCase() }] : []),
          ...(patch.assignedToUserId !== undefined && patch.assignedToUserId !== task.assignedToUserId ? [{ organizationId, taskId: task.id, actorUserId: userId, action: "assignee_changed", fromValue: task.assignedToUserId, toValue: patch.assignedToUserId as string | null }] : []),
          ...(patch.dueAt !== undefined && patch.dueAt !== task.dueAt ? [{ organizationId, taskId: task.id, actorUserId: userId, action: "due_date_changed", fromValue: task.dueAt?.toISOString() ?? null, toValue: (patch.dueAt as Date | null)?.toISOString() ?? null }] : []),
        ],
      });
      const nextAssignee = patch.assignedToUserId as string | null | undefined;
      if (nextAssignee && nextAssignee !== userId && nextAssignee !== task.assignedToUserId) {
        await tx.notification.create({ data: { organizationId, recipientUserId: nextAssignee, taskId: task.id, type: "ACTIVITY_ASSIGNED", title: "Task assigned to you", body: String(patch.title ?? task.title) } });
      }
      if (statusChanged && patch.status === "COMPLETED" && task.createdByUserId !== userId) {
        await tx.notification.create({ data: { organizationId, recipientUserId: task.createdByUserId, taskId: task.id, type: "ACTIVITY_COMPLETED", title: "Task completed", body: String(patch.title ?? task.title) } });
      }
      if (statusChanged && patch.status === "COMPLETED" && task.recurrenceFrequency) {
        await this.createRecurringTask(tx, task, userId);
      }
      return tx.task.findFirstOrThrow({ where: { id: task.id, organizationId }, include: this.taskInclude() });
    });
    return { data: this.present(updated) };
  }

  @Delete(":id")
  async archive(@Req() request: HttpRequest, @Param("id") id: string) {
    this.requirePermission(request, "archive");
    const { organizationId } = this.context(request);
    const task = await this.findTask(request, id);
    const result = await this.prisma.task.updateMany({ where: { id: task.id, organizationId, archivedAt: null }, data: { archivedAt: new Date() } });
    if (!result.count) throw this.notFound("Task not found");
    return { ok: true };
  }

  @Post(":id/subtasks")
  async createSubtask(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "create");
    const { organizationId, userId } = this.context(request);
    this.requireAssigneePermission(request, body?.assignedToUserId, userId);
    this.requireCategoryPermission(request, body?.category);
    const parent = await this.findTask(request, id);
    const created = await this.createTaskRecord(organizationId, userId, { ...body, projectId: body?.projectId ?? parent.projectId, parentTaskId: parent.id });
    return { data: this.present(created) };
  }

  @Post(":id/checklist")
  async addChecklistItem(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId } = this.context(request);
    const task = await this.findTask(request, id, "update");
    const last = await this.prisma.taskChecklistItem.findFirst({ where: { organizationId, taskId: task.id }, orderBy: { position: "desc" }, select: { position: true } });
    const item = await this.prisma.taskChecklistItem.create({
      data: { organizationId, taskId: task.id, title: this.requiredText(body?.title, "title", 240), position: (last?.position ?? -1) + 1 },
    });
    return { data: item };
  }

  @Patch(":id/checklist/:itemId")
  async updateChecklistItem(@Req() request: HttpRequest, @Param("id") id: string, @Param("itemId") itemId: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId, userId } = this.context(request);
    const task = await this.findTask(request, id, "update");
    const patch = {
      ...("title" in (body ?? {}) ? { title: this.requiredText(body.title, "title", 240) } : {}),
      ...("completed" in (body ?? {}) ? { completedAt: body.completed === true ? new Date() : null, completedByUserId: body.completed === true ? userId : null } : {}),
    };
    if (!Object.keys(patch).length) throw this.invalid("Provide a checklist item field");
    const result = await this.prisma.taskChecklistItem.updateMany({ where: { id: this.uuid(itemId, "itemId"), organizationId, taskId: task.id }, data: patch });
    if (!result.count) throw this.notFound("Checklist item not found");
    return { data: await this.prisma.taskChecklistItem.findFirstOrThrow({ where: { id: itemId, organizationId } }) };
  }

  @Delete(":id/checklist/:itemId")
  async deleteChecklistItem(@Req() request: HttpRequest, @Param("id") id: string, @Param("itemId") itemId: string) {
    this.requirePermission(request, "update");
    const { organizationId } = this.context(request);
    const task = await this.findTask(request, id, "update");
    const result = await this.prisma.taskChecklistItem.deleteMany({ where: { id: this.uuid(itemId, "itemId"), organizationId, taskId: task.id } });
    if (!result.count) throw this.notFound("Checklist item not found");
    return { ok: true };
  }

  @Post(":id/dependencies")
  async addDependency(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId, userId } = this.context(request);
    const task = await this.findTask(request, id, "update");
    const dependsOnTaskId = this.uuid(body?.dependsOnTaskId, "dependsOnTaskId");
    if (task.id === dependsOnTaskId) throw this.invalid("A task cannot depend on itself");
    const prerequisite = await this.prisma.task.findFirst({ where: { id: dependsOnTaskId, organizationId, archivedAt: null }, select: { id: true } });
    if (!prerequisite) throw this.invalid("dependsOnTaskId must identify an active task in this workspace");
    await this.assertNoDependencyCycle(organizationId, task.id, dependsOnTaskId);
    const dependency = await this.prisma.taskDependency.create({
      data: { organizationId, taskId: task.id, dependsOnTaskId, createdByUserId: userId },
    });
    return { data: dependency };
  }

  @Delete(":id/dependencies/:dependencyId")
  async removeDependency(@Req() request: HttpRequest, @Param("id") id: string, @Param("dependencyId") dependencyId: string) {
    this.requirePermission(request, "update");
    const { organizationId } = this.context(request);
    const task = await this.findTask(request, id, "update");
    const result = await this.prisma.taskDependency.deleteMany({ where: { id: this.uuid(dependencyId, "dependencyId"), organizationId, taskId: task.id } });
    if (!result.count) throw this.notFound("Task dependency not found");
    return { ok: true };
  }

  @Get(":id/comments")
  async comments(@Req() request: HttpRequest, @Param("id") id: string) {
    this.requirePermission(request, "view");
    const { organizationId } = this.context(request);
    const task = await this.findTask(request, id);
    const comments = await this.prisma.taskComment.findMany({
      where: { organizationId, taskId: task.id },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { author: { include: { user: { select: { name: true } } } } },
    });
    return { data: comments.map((comment) => ({ id: comment.id, body: comment.body, authorName: comment.author.user.name, createdAt: comment.createdAt.toISOString() })) };
  }

  @Post(":id/comments")
  async addComment(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requirePermission(request, "update");
    const { organizationId, userId } = this.context(request);
    const task = await this.findTask(request, id);
    const created = await this.prisma.$transaction(async (tx) => {
      const comment = await tx.taskComment.create({
        data: { organizationId, taskId: task.id, authorUserId: userId, body: this.requiredText(body?.body, "body", 4000) },
        include: { author: { include: { user: { select: { name: true } } } } },
      });
      await tx.taskHistory.create({ data: { organizationId, taskId: task.id, actorUserId: userId, action: "comment_added" } });
      return comment;
    });
    return { data: { id: created.id, body: created.body, authorName: created.author.user.name, createdAt: created.createdAt.toISOString() } };
  }

  @Get(":id/history")
  async history(@Req() request: HttpRequest, @Param("id") id: string) {
    this.requirePermission(request, "view");
    const { organizationId } = this.context(request);
    const task = await this.findTask(request, id);
    const history = await this.prisma.taskHistory.findMany({
      where: { organizationId, taskId: task.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      include: { actor: { include: { user: { select: { name: true } } } } },
    });
    return { data: history.map((event) => ({ id: event.id, action: event.action, fromValue: event.fromValue, toValue: event.toValue, actorName: event.actor.user.name, createdAt: event.createdAt.toISOString() })) };
  }

  private async createTaskRecord(
    organizationId: string,
    userId: string,
    body: Record<string, unknown>,
    checklistItems: string[] = [],
  ) {
    const stages = await this.ensureStages(organizationId);
    const status = body?.status === undefined ? "OPEN" : this.enumValue(body.status, statuses, "status");
    const requestedStage = body?.stageId ? this.uuid(body.stageId, "stageId") : undefined;
    const stage = requestedStage
      ? stages.find((item) => item.id === requestedStage)
      : stages.find((item) => item.status === status);
    if (!stage) throw this.invalid("stageId must identify an active task stage");
    const assignedToUserId = await this.assigneeId(organizationId, userId, body?.assignedToUserId ?? userId);
    const projectId = await this.projectId(organizationId, body?.projectId);
    const parentTaskId = body?.parentTaskId === undefined ? null : this.uuid(body.parentTaskId, "parentTaskId");
    if (parentTaskId) {
      const parent = await this.prisma.task.findFirst({ where: { id: parentTaskId, organizationId, archivedAt: null }, select: { id: true } });
      if (!parent) throw this.invalid("parentTaskId must identify an active task in this workspace");
    }
    const dueAt = this.dateValue(body?.dueAt, "dueAt");
    const relatedToType = body?.relatedToType === undefined || body.relatedToType === null ? null : this.enumValue(body.relatedToType, relatedTypes, "relatedToType");
    const relatedToId = body?.relatedToId === undefined || body.relatedToId === null ? null : this.uuid(body.relatedToId, "relatedToId");
    if ((relatedToType === null) !== (relatedToId === null)) throw this.invalid("relatedToType and relatedToId must be provided together");
    const frequency = body?.recurrenceFrequency === undefined || body.recurrenceFrequency === null || body.recurrenceFrequency === ""
      ? null
      : this.enumValue(body.recurrenceFrequency, frequencies, "recurrenceFrequency");
    const interval = this.integer(body?.recurrenceInterval, 1, 365, "recurrenceInterval", 1);
    const recurrenceEndAt = this.dateValue(body?.recurrenceEndAt, "recurrenceEndAt");
    if (frequency && recurrenceEndAt && recurrenceEndAt < new Date()) throw this.invalid("recurrenceEndAt must be in the future");
    const priority = body?.priority === undefined ? "NORMAL" : this.enumValue(body.priority, priorities, "priority");
    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          organizationId,
          stageId: stage.id,
          projectId,
          parentTaskId,
          title: this.requiredText(body?.title, "title", 160),
          description: this.optionalText(body?.description, "description", 10000),
          status: stage.status,
          priority,
          dueAt,
          assignedToUserId,
          relatedToType,
          relatedToId,
          createdByUserId: userId,
          recurrenceFrequency: frequency,
          recurrenceInterval: interval,
          recurrenceEndAt: frequency ? recurrenceEndAt : null,
          category: body?.category === undefined || body.category === null ? null : this.enumValue(body.category, ["GENERAL", "FOLLOW_UP", "DEMO", "FIELD_VISIT", "LEAD_VERIFICATION", "CUSTOMER_MEETING", "OTHER"] as const, "category"),
          ...(checklistItems.length ? { checklistItems: { create: checklistItems.map((title, position) => ({ organizationId, title, position })) } } : {}),
        },
        include: this.taskInclude(),
      });
      await tx.taskHistory.create({ data: { organizationId, taskId: created.id, actorUserId: userId, action: "created", toValue: created.status.toLowerCase() } });
      if (assignedToUserId && assignedToUserId !== userId) {
        await tx.notification.create({ data: { organizationId, recipientUserId: assignedToUserId, taskId: created.id, type: "ACTIVITY_ASSIGNED", title: "Task assigned to you", body: created.title } });
      }
      return created;
    });
    return task;
  }

  private async createRecurringTask(tx: Prisma.TransactionClient, task: {
    id: string;
    organizationId: string;
    stageId: string;
    projectId: string | null;
    title: string;
    description: string | null;
    priority: "LOW" | "NORMAL" | "HIGH";
    dueAt: Date | null;
    assignedToUserId: string | null;
    relatedToType: "LEAD" | "CONTACT" | "COMPANY" | "DEAL" | null;
    relatedToId: string | null;
    recurrenceFrequency: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | null;
    recurrenceInterval: number;
    recurrenceEndAt: Date | null;
  }, actorUserId: string) {
    if (!task.recurrenceFrequency) return;
    const dueAt = this.nextDate(task.dueAt ?? new Date(), task.recurrenceFrequency, task.recurrenceInterval);
    if (task.recurrenceEndAt && dueAt > task.recurrenceEndAt) return;
    const exists = await tx.task.findFirst({ where: { organizationId: task.organizationId, recurrenceParentId: task.id }, select: { id: true } });
    if (exists) return;
    await tx.task.create({
      data: {
        organizationId: task.organizationId,
        stageId: task.stageId,
        projectId: task.projectId,
        recurrenceParentId: task.id,
        recurrenceFrequency: task.recurrenceFrequency,
        recurrenceInterval: task.recurrenceInterval,
        recurrenceEndAt: task.recurrenceEndAt,
        title: task.title,
        description: task.description,
        priority: task.priority,
        dueAt,
        assignedToUserId: task.assignedToUserId,
        relatedToType: task.relatedToType,
        relatedToId: task.relatedToId,
        createdByUserId: actorUserId,
      },
    });
  }

  private async ensureStages(organizationId: string) {
    return ensureTaskStages(this.prisma, organizationId);
  }

  private async findTask(request: HttpRequest, id: string, action: "view" | "update" | "archive" = "view") {
    const { organizationId, userId } = this.context(request);
    const task = await this.prisma.task.findFirst({
      where: {
        id: this.uuid(id, "id"),
        organizationId,
        archivedAt: null,
        ...(request.organizationRole === "sales_rep" ? { OR: [{ assignedToUserId: userId }, { createdByUserId: userId }] } : {}),
      },
      include: this.taskInclude(),
    });
    if (!task) throw this.notFound("Task not found");
    if (this.isFieldWorkCategory(task.category)) {
      requireWorkspacePermission(request, action === "view" ? "field_work.view" : "field_work.update");
    }
    return task;
  }

  private async assigneeId(organizationId: string, userId: string, value: unknown): Promise<string | null> {
    if (value === null || value === "") return null;
    const assigneeId = value === undefined ? userId : this.uuid(value, "assignedToUserId");
    const membership = await this.prisma.membership.findFirst({ where: { organizationId, userId: assigneeId, status: "ACTIVE", user: { status: "ACTIVE" } }, select: { userId: true } });
    if (!membership) throw this.invalid("assignedToUserId must identify an active workspace member");
    return assigneeId;
  }

  private async projectId(organizationId: string, value: unknown): Promise<string | null> {
    if (value === undefined || value === null || value === "") return null;
    const projectId = this.uuid(value, "projectId");
    const project = await this.prisma.taskProject.findFirst({ where: { id: projectId, organizationId, archivedAt: null }, select: { id: true } });
    if (!project) throw this.invalid("projectId must identify an active project in this workspace");
    return project.id;
  }

  private requireAssigneePermission(request: HttpRequest, assignedToValue: unknown, userId: string) {
    if (assignedToValue !== undefined && assignedToValue !== null && assignedToValue !== "" && assignedToValue !== userId) {
      requireWorkspacePermission(request, "tasks.assign");
    }
  }

  private requireCategoryPermission(request: HttpRequest, category: unknown) {
    if (category !== undefined && category !== null && this.isFieldWorkCategory(String(category).toUpperCase())) {
      requireWorkspacePermission(request, "field_work.schedule");
    }
  }

  private async assertDependenciesComplete(organizationId: string, taskId: string) {
    const incomplete = await this.prisma.taskDependency.count({
      where: { organizationId, taskId, dependsOn: { status: { not: "COMPLETED" }, archivedAt: null } },
    });
    if (incomplete) throw new ConflictException({ code: "task_dependencies_incomplete", message: "Complete all prerequisite tasks before completing this task." });
  }

  private async assertNoDependencyCycle(organizationId: string, taskId: string, dependsOnTaskId: string) {
    const visited = new Set<string>();
    let frontier = [dependsOnTaskId];
    while (frontier.length) {
      if (frontier.includes(taskId)) throw this.invalid("This dependency would create a cycle");
      const unseen = frontier.filter((id) => !visited.has(id));
      if (!unseen.length) return;
      unseen.forEach((id) => visited.add(id));
      const edges = await this.prisma.taskDependency.findMany({
        where: { organizationId, taskId: { in: unseen } },
        select: { dependsOnTaskId: true },
      });
      frontier = edges.map(({ dependsOnTaskId: nextId }) => nextId);
    }
  }

  private taskInclude() {
    return {
      stage: true,
      project: { select: { id: true, name: true, color: true } },
      assignee: { include: { user: { select: { id: true, name: true } } } },
      creator: { include: { user: { select: { id: true, name: true } } } },
      checklistItems: { orderBy: { position: "asc" as const } },
      dependencies: { include: { dependsOn: { select: { id: true, title: true, status: true } } } },
      subtasks: { where: { archivedAt: null }, select: { id: true, title: true, status: true, dueAt: true } },
    } as const;
  }

  private present(task: {
    id: string;
    organizationId: string;
    projectId: string | null;
    parentTaskId: string | null;
    recurrenceParentId: string | null;
    recurrenceFrequency: string | null;
    recurrenceInterval: number;
    recurrenceEndAt: Date | null;
    category: string | null;
    title: string;
    description: string | null;
    status: string;
    priority: string;
    dueAt: Date | null;
    completedAt: Date | null;
    assignedToUserId: string | null;
    relatedToType: string | null;
    relatedToId: string | null;
    createdByUserId: string;
    createdAt: Date;
    updatedAt: Date;
    stage: { id: string; name: string; status: string; position: number; color: string };
    project: { id: string; name: string; color: string } | null;
    assignee: { user: { id: string; name: string } } | null;
    creator: { user: { id: string; name: string } };
    checklistItems: Array<{ id: string; title: string; position: number; completedAt: Date | null }>;
    dependencies: Array<{ dependsOn: { id: string; title: string; status: string } }>;
    subtasks: Array<{ id: string; title: string; status: string; dueAt: Date | null }>;
  }) {
    return {
      id: task.id,
      organizationId: task.organizationId,
      projectId: task.projectId,
      project: task.project,
      stage: task.stage,
      parentTaskId: task.parentTaskId,
      recurrenceParentId: task.recurrenceParentId,
      recurrenceFrequency: task.recurrenceFrequency?.toLowerCase() ?? null,
      recurrenceInterval: task.recurrenceInterval,
      recurrenceEndAt: task.recurrenceEndAt?.toISOString() ?? null,
      category: task.category?.toLowerCase() ?? null,
      title: task.title,
      description: task.description,
      status: task.status.toLowerCase(),
      priority: task.priority.toLowerCase(),
      dueAt: task.dueAt?.toISOString() ?? null,
      completedAt: task.completedAt?.toISOString() ?? null,
      assignedToUserId: task.assignedToUserId,
      assignedToName: task.assignee?.user.name ?? null,
      relatedToType: task.relatedToType?.toLowerCase() ?? null,
      relatedToId: task.relatedToId,
      createdByUserId: task.createdByUserId,
      createdByName: task.creator.user.name,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
      checklistItems: task.checklistItems.map((item) => ({ ...item, completed: Boolean(item.completedAt), completedAt: item.completedAt?.toISOString() ?? null })),
      dependencies: task.dependencies.map(({ dependsOn }) => ({ ...dependsOn, status: dependsOn.status.toLowerCase() })),
      subtasks: task.subtasks.map((subtask) => ({ ...subtask, status: subtask.status.toLowerCase(), dueAt: subtask.dueAt?.toISOString() ?? null })),
    };
  }

  private nextDate(date: Date, frequency: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY", interval: number) {
    const next = new Date(date);
    if (frequency === "DAILY") next.setUTCDate(next.getUTCDate() + interval);
    else if (frequency === "WEEKLY") next.setUTCDate(next.getUTCDate() + 7 * interval);
    else if (frequency === "MONTHLY") next.setUTCMonth(next.getUTCMonth() + interval);
    else next.setUTCFullYear(next.getUTCFullYear() + interval);
    return next;
  }

  private requirePermission(request: HttpRequest, action: "view" | "create" | "update" | "archive") {
    requireWorkspaceModule(request, "tasks");
    requireWorkspacePermission(request, `tasks.${action}` as "tasks.view" | "tasks.create" | "tasks.update" | "tasks.archive");
  }

  private context(request: HttpRequest) {
    if (!request.orgId || !request.userId) throw new UnauthorizedException({ code: "unauthorized", message: "Authenticated organization context required" });
    return { organizationId: request.orgId, userId: request.userId };
  }

  private enumValue<const T extends readonly string[]>(value: unknown, values: T, field: string): T[number] {
    if (typeof value !== "string") throw this.invalid(`${field} is invalid`);
    const normalized = value.toUpperCase();
    if (!values.includes(normalized)) throw this.invalid(`${field} is invalid`);
    return normalized as T[number];
  }

  private requiredText(value: unknown, field: string, maxLength: number) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) throw this.invalid(`${field} must be between 1 and ${maxLength} characters`);
    return value.trim();
  }

  private optionalText(value: unknown, field: string, maxLength: number): string | null {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string" || value.length > maxLength) throw this.invalid(`${field} must be at most ${maxLength} characters`);
    return value.trim() || null;
  }

  private stringArray(value: unknown, field: string, maxItems: number, maxLength: number) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > maxItems) throw this.invalid(`${field} must contain at most ${maxItems} items`);
    return value.map((item, index) => this.requiredText(item, `${field}[${index}]`, maxLength));
  }

  private integer(value: unknown, min: number, max: number, field: string, fallback?: number) {
    if (value === undefined && fallback !== undefined) return fallback;
    const parsed = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw this.invalid(`${field} must be between ${min} and ${max}`);
    return parsed;
  }

  private dateValue(value: unknown, field: string) {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string" && !(value instanceof Date)) throw this.invalid(`${field} must be a valid date`);
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw this.invalid(`${field} must be a valid date`);
    return date;
  }

  private uuid(value: unknown, field: string) {
    if (typeof value !== "string" || !uuidPattern.test(value)) throw this.invalid(`${field} must be a valid UUID`);
    return value;
  }

  private isFieldWorkCategory(category: string | null) {
    return ["DEMO", "FIELD_VISIT", "LEAD_VERIFICATION", "CUSTOMER_MEETING"].includes(category ?? "");
  }

  private invalid(message: string) {
    return new BadRequestException({ code: "validation_error", message });
  }

  private notFound(message: string) {
    return new NotFoundException({ code: "not_found", message });
  }
}
