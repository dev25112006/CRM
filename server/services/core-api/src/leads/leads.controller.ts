import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, Logger, NotFoundException, Param, Patch, PayloadTooLargeException, Post, Query, Req, UnauthorizedException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { HttpRequest } from "../common/http.types.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { assignedOwnerFilter, requireRecordArchive, requireRecordWrite } from "../auth/record-permissions.js";
import { hasWorkspaceModule, hasWorkspacePermission, requireWorkspaceModule, requireWorkspacePermission } from "../auth/workspace-permissions.js";
import { AutomationsService } from "../automations/automations.service.js";
import { ensureTaskStages } from "../tasks/task-stages.js";

const sources = ["website", "facebook", "instagram", "meta_ads", "google", "referral", "linkedin", "other"] as const;
const sortFields = ["createdAt", "name", "company"] as const;
const sortOrders = ["asc", "desc"] as const;
const assignmentScopes = ["selected", "all"] as const;
const assignmentManagers = new Set(["owner", "admin"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function memberCanViewTasks(member: {
  role: string;
  enabledModules: string[];
  customRoleId: string | null;
  customRole: { permissions: unknown } | null;
}) {
  if (member.role === "OWNER" || member.role === "ADMIN") return true;
  if (!member.enabledModules.includes("tasks")) return false;
  if (member.customRoleId === null) return true;
  return Array.isArray(member.customRole?.permissions) && member.customRole.permissions.includes("tasks.view");
}
type LeadSourceValue = (typeof sources)[number];
type DbLeadSource = "WEBSITE" | "FACEBOOK" | "INSTAGRAM" | "META_ADS" | "GOOGLE" | "REFERRAL" | "LINKEDIN" | "OTHER";
type LeadImportRow = { row: number; name: string; company: string; source: LeadSourceValue; status: string; errors: string[] };
type LeadAssignment = { leadId: string; ownerUserId: string };
const sourceToDatabase: Record<LeadSourceValue, DbLeadSource> = { website: "WEBSITE", facebook: "FACEBOOK", instagram: "INSTAGRAM", meta_ads: "META_ADS", google: "GOOGLE", referral: "REFERRAL", linkedin: "LINKEDIN", other: "OTHER" };

@Controller("leads")
export class LeadsController {
  private readonly logger = new Logger(LeadsController.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AutomationsService) private readonly automations: AutomationsService,
  ) {}

  @Get()
  async list(
    @Req() request: HttpRequest,
    @Query("q") query?: string,
    @Query("source") source?: string,
    @Query("status") status?: string,
    @Query("page") pageValue?: string,
    @Query("pageSize") pageSizeValue?: string,
    @Query("sortBy") sortByValue?: string,
    @Query("sortOrder") sortOrderValue?: string,
    @Query("followUp") followUpValue?: string,
    @Query("statuses") statusesValue?: string,
    @Query("assignees") assigneesValue?: string,
  ) {
    requireWorkspacePermission(request, "leads.view");
    const organizationId = this.organizationId(request);
    if (source && !sources.includes(source as LeadSourceValue)) throw this.invalid("source");
    const selectedStatuses = (statusesValue ? statusesValue.split(",").filter(Boolean) : status ? [status] : [])
      .map((value) => this.normalizeLeadStatus(value));
    const followUp = followUpValue ?? "any";
    if (!["any", "today", "tomorrow", "overdue", "scheduled"].includes(followUp)) throw this.invalid("Invalid follow-up filter");
    const selectedAssignees = assigneesValue ? [...new Set(assigneesValue.split(",").filter(Boolean))] : [];
    if (selectedAssignees.some((id) => !uuidPattern.test(id))) throw this.invalid("Invalid assigned user filter");
    if (selectedAssignees.length) {
      const valid = await this.prisma.membership.count({ where: { organizationId: this.organizationId(request), userId: { in: selectedAssignees }, status: "ACTIVE" } });
      if (valid !== selectedAssignees.length) throw this.invalid("One or more assigned users are not active in this workspace");
    }
    if (query && query.length > 120) throw this.invalid("q must be at most 120 characters");
    const { page, pageSize } = this.pagination(pageValue, pageSizeValue);
    const sortBy = sortByValue ?? "createdAt";
    const sortOrder = sortOrderValue ?? "desc";
    if (!sortFields.includes(sortBy as (typeof sortFields)[number])) throw this.invalid("Invalid sortBy value");
    if (!sortOrders.includes(sortOrder as (typeof sortOrders)[number])) throw this.invalid("Invalid sortOrder value");
    const orderBy = sortBy === "name" ? { name: sortOrder as "asc" | "desc" } : sortBy === "company" ? { company: sortOrder as "asc" | "desc" } : { createdAt: sortOrder as "asc" | "desc" };
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
    const [todayStart, tomorrowStart, dayAfterTomorrowStart] = this.dayBounds(new Date(), organization?.timezone ?? "UTC");
    const followUpWhere: Prisma.LeadWhereInput = followUp === "today" ? { followUpAt: { gte: todayStart, lt: tomorrowStart } }
      : followUp === "tomorrow" ? { followUpAt: { gte: tomorrowStart, lt: dayAfterTomorrowStart } }
        : followUp === "overdue" ? { followUpAt: { lt: todayStart } }
          : followUp === "scheduled" ? { followUpAt: { not: null } } : {};
    const where: Prisma.LeadWhereInput = {
      organizationId,
      archivedAt: null,
      ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}),
      ...(source ? { source: sourceToDatabase[source as LeadSourceValue] } : {}),
      ...(selectedStatuses.length ? { status: { in: selectedStatuses } } : {}),
      AND: [
        ...(selectedAssignees.length ? [{ ownerUserId: { in: selectedAssignees } }] : []),
        ...(Object.keys(followUpWhere).length ? [followUpWhere] : []),
      ],
      ...(query?.trim() ? { OR: [
        { name: { contains: query.trim(), mode: "insensitive" as const } },
        { company: { contains: query.trim(), mode: "insensitive" as const } },
      ] } : {}),
    };
    const [total, leads] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { owner: { include: { user: { select: { name: true } } } } },
      }),
    ]);
    return {
      data: leads.map((lead) => this.present(lead)),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  @Get("follow-up-summary")
  async followUpSummary(@Req() request: HttpRequest) {
    requireWorkspacePermission(request, "leads.view");
    const organizationId = this.organizationId(request);
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
    const [todayStart, tomorrowStart, dayAfterTomorrowStart] = this.dayBounds(new Date(), organization?.timezone ?? "UTC");
    const scope = { organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) };
    const [today, tomorrow, overdue] = await Promise.all([
      this.prisma.lead.count({ where: { ...scope, followUpAt: { gte: todayStart, lt: tomorrowStart } } }),
      this.prisma.lead.count({ where: { ...scope, followUpAt: { gte: tomorrowStart, lt: dayAfterTomorrowStart } } }),
      this.prisma.lead.count({ where: { ...scope, followUpAt: { lt: todayStart } } }),
    ]);
    return { data: { today, tomorrow, overdue } };
  }

  @Get("analytics")
  async analytics(@Req() request: HttpRequest) {
    requireWorkspacePermission(request, "leads.view");
    const organizationId = this.organizationId(request);
    const where = { organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) };
    const [sourcesByCount, statusesByCount] = await Promise.all([
      this.prisma.lead.groupBy({ by: ["source"], where, _count: { _all: true } }),
      this.prisma.lead.groupBy({ by: ["status"], where, _count: { _all: true } }),
    ]);
    return { data: {
      bySource: sourcesByCount.map(({ source, _count }) => ({ label: source.toLowerCase(), value: _count._all })),
      byStatus: statusesByCount.map(({ status, _count }) => ({ label: status.toLowerCase().replaceAll("_", " "), value: _count._all })),
    } };
  }

  @Get("export")
  async export(
    @Req() request: HttpRequest,
    @Query("q") query?: string,
    @Query("source") source?: string,
    @Query("status") status?: string,
    @Query("sortBy") sortByValue?: string,
    @Query("sortOrder") sortOrderValue?: string,
    @Query("followUp") followUpValue?: string,
    @Query("statuses") statusesValue?: string,
    @Query("assignees") assigneesValue?: string,
  ) {
    requireWorkspacePermission(request, "leads.view");
    const organizationId = this.organizationId(request);
    if (source && !sources.includes(source as LeadSourceValue)) throw this.invalid("Invalid source filter");
    const selectedStatuses = (statusesValue ? statusesValue.split(",").filter(Boolean) : status ? [status] : [])
      .map((value) => this.normalizeLeadStatus(value));
    const followUp = followUpValue ?? "any";
    if (!["any", "today", "tomorrow", "overdue", "scheduled"].includes(followUp)) throw this.invalid("Invalid follow-up filter");
    const selectedAssignees = assigneesValue ? [...new Set(assigneesValue.split(",").filter(Boolean))] : [];
    if (selectedAssignees.some((id) => !uuidPattern.test(id))) throw this.invalid("Invalid assigned user filter");
    if (selectedAssignees.length) {
      const valid = await this.prisma.membership.count({ where: { organizationId: this.organizationId(request), userId: { in: selectedAssignees }, status: "ACTIVE" } });
      if (valid !== selectedAssignees.length) throw this.invalid("One or more assigned users are not active in this workspace");
    }
    if (query && query.length > 120) throw this.invalid("q must be at most 120 characters");
    const sortBy = sortByValue ?? "createdAt";
    const sortOrder = sortOrderValue ?? "desc";
    if (!sortFields.includes(sortBy as (typeof sortFields)[number])) throw this.invalid("Invalid sortBy value");
    if (!sortOrders.includes(sortOrder as (typeof sortOrders)[number])) throw this.invalid("Invalid sortOrder value");
    const orderBy = sortBy === "name" ? { name: sortOrder as "asc" | "desc" }
      : sortBy === "company" ? { company: sortOrder as "asc" | "desc" }
        : { createdAt: sortOrder as "asc" | "desc" };
    const organization = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
    const [todayStart, tomorrowStart, dayAfterTomorrowStart] = this.dayBounds(new Date(), organization?.timezone ?? "UTC");
    const followUpWhere: Prisma.LeadWhereInput = followUp === "today" ? { followUpAt: { gte: todayStart, lt: tomorrowStart } }
      : followUp === "tomorrow" ? { followUpAt: { gte: tomorrowStart, lt: dayAfterTomorrowStart } }
        : followUp === "overdue" ? { followUpAt: { lt: todayStart } }
          : followUp === "scheduled" ? { followUpAt: { not: null } } : {};
    const where: Prisma.LeadWhereInput = {
      organizationId,
      archivedAt: null,
      ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}),
      ...(source ? { source: sourceToDatabase[source as LeadSourceValue] } : {}),
      ...(selectedStatuses.length ? { status: { in: selectedStatuses } } : {}),
      AND: [
        ...(selectedAssignees.length ? [{ ownerUserId: { in: selectedAssignees } }] : []),
        ...(Object.keys(followUpWhere).length ? [followUpWhere] : []),
      ],
      ...(query?.trim() ? { OR: [
        { name: { contains: query.trim(), mode: "insensitive" as const } },
        { company: { contains: query.trim(), mode: "insensitive" as const } },
      ] } : {}),
    };
    const total = await this.prisma.lead.count({ where });
    if (total > 10_000) {
      throw new PayloadTooLargeException({ code: "export_too_large", message: "Narrow your filters to export no more than 10,000 leads at a time" });
    }
    const leads = await this.prisma.lead.findMany({
      where,
      orderBy,
      take: 10_000,
      select: {
        name: true,
        company: true,
        source: true,
        status: true,
        createdAt: true,
        owner: { select: { user: { select: { name: true } } } },
      },
    });
    await this.prisma.auditLog.create({
      data: { organizationId, actorUserId: request.userId!, action: "CREATE", resourceType: "lead_export" },
    });
    return {
      data: leads.map((lead) => ({
        name: lead.name,
        company: lead.company,
        source: lead.source.toLowerCase(),
        status: lead.status.toLowerCase(),
        owner: lead.owner.user.name,
        createdAt: lead.createdAt.toISOString(),
      })),
    };
  }

  @Post("import/validate")
  async validateImport(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireLeadPermission(request, "create");
    const { organizationId } = this.context(request);
    const rows = this.parseLeadImportRows(body?.rows);
    const validatedRows = await this.validateLeadImport(organizationId, rows, this.prisma);
    const responseRows = validatedRows.map(({ row, name, company, source, status, errors }) => ({
      row, name, company, source, status, errors,
    }));
    return {
      data: {
        rows: responseRows,
        validCount: responseRows.filter(({ errors }) => errors.length === 0).length,
        canImport: responseRows.length > 0 && responseRows.every(({ errors }) => errors.length === 0),
      },
    };
  }

  @Post("import")
  async importLeads(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireLeadPermission(request, "create");
    const { organizationId, userId } = this.context(request);
    const rows = this.parseLeadImportRows(body?.rows);
    const generatedTaskIds: string[] = [];
    try {
      const created = await this.prisma.$transaction(async (transaction) => {
        const validatedRows = await this.validateLeadImport(organizationId, rows, transaction);
        const invalidRows = validatedRows.filter(({ errors }) => errors.length > 0);
        if (invalidRows.length > 0) {
          throw new BadRequestException({
            code: "lead_import_conflict",
            message: "Lead import validation changed. Review the rows and retry.",
            rows: invalidRows.map(({ row, errors }) => ({ row, errors })),
          });
        }
        const results = [];
        for (const row of validatedRows) {
          const ownerUserId = await this.nextLeadOwner(transaction, organizationId, userId);
          const lead = await transaction.lead.create({
            data: {
              organizationId,
              name: row.name,
              company: row.company,
              source: sourceToDatabase[row.source],
              status: row.status,
              ownerUserId,
              createdByUserId: userId,
            },
            include: { owner: { include: { user: { select: { name: true } } } } },
          });
          await transaction.leadAssignmentHistory.create({
            data: { organizationId, leadId: lead.id, fromUserId: null, toUserId: ownerUserId, actorUserId: userId },
          });
          generatedTaskIds.push(...((await this.automations.runForLead(transaction, {
            organizationId,
            actorUserId: userId,
            leadId: lead.id,
            leadName: lead.name,
            leadOwnerUserId: lead.ownerUserId,
            status: this.normalizeLeadStatus(lead.status),
            event: "lead_created",
          })) ?? []));
          results.push(lead);
        }
        return results;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      await this.auditGeneratedTasks(generatedTaskIds, organizationId, userId);
      return { data: { createdCount: created.length } };
    } catch (error) {
      if (this.prismaCode(error) === "P2034") {
        throw new BadRequestException({ code: "lead_import_conflict", message: "Lead data changed while importing. No leads were imported; validate the file again." });
      }
      throw error;
    }
  }

  @Post()
  async create(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireLeadPermission(request, "create");
    const { organizationId, userId } = this.context(request);
    const name = this.requiredText(body?.name, "name", 120);
    const company = this.requiredText(body?.company, "company", 160);
    const emailValue = this.optionalText(body?.email, "email", 254);
    if (emailValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) throw this.invalid("email must be a valid email address");
    const email = emailValue?.toLowerCase() ?? null;
    const phone = this.optionalText(body?.phone, "phone", 40);
    const source = this.resolveLeadSource(body);
    const status = this.normalizeLeadStatus(body?.status ?? "new");
    const result = await this.prisma.$transaction(async (tx) => {
      if (email || (phone && this.phoneDigits(phone).length >= 7)) {
        const where: Prisma.LeadWhereInput = {
          organizationId,
          archivedAt: null,
          ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}),
          OR: [
            ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
            ...(phone && this.phoneDigits(phone).length >= 7 ? [{ phone: { contains: this.phoneDigits(phone).slice(-7) } }] : []),
          ],
        };
        const candidates = await tx.lead.findMany({ where, take: 100, select: { id: true, name: true, company: true, email: true, phone: true } });
        const normalizedEmail = email?.toLowerCase();
        const normalizedPhone = phone ? this.phoneDigits(phone) : "";
        const duplicates = candidates.filter((candidate) =>
          (normalizedEmail && candidate.email?.toLowerCase() === normalizedEmail)
          || (normalizedPhone.length >= 7 && this.phoneDigits(candidate.phone ?? "") === normalizedPhone),
        );
        if (duplicates.length) {
          throw new ConflictException({
            code: "duplicate_lead",
            message: "A lead with this email or phone already exists in this workspace.",
            details: { duplicates: duplicates.map(({ id, name: existingName, company: existingCompany }) => ({ id, name: existingName, company: existingCompany })) },
          });
        }
      }
      const ownerUserId = await this.nextLeadOwner(tx, organizationId, userId);
      const createdLead = await tx.lead.create({
        data: {
          organizationId,
          name,
          company,
          ...(email ? { email } : {}),
          ...(phone ? { phone } : {}),
          source: sourceToDatabase[source],
          status,
          ownerUserId,
          createdByUserId: userId,
        },
        include: { owner: { include: { user: { select: { name: true } } } } },
      });
      await tx.leadAssignmentHistory.create({
        data: { organizationId, leadId: createdLead.id, fromUserId: null, toUserId: ownerUserId, actorUserId: userId },
      });
      const generatedTaskIds = await this.automations.runForLead(tx, {
        organizationId,
        actorUserId: userId,
        leadId: createdLead.id,
        leadName: createdLead.name,
        leadOwnerUserId: createdLead.ownerUserId,
        status: this.normalizeLeadStatus(createdLead.status),
        event: "lead_created",
      });
      return { lead: createdLead, generatedTaskIds: generatedTaskIds ?? [] };
    });
    await this.auditGeneratedTasks(result.generatedTaskIds, organizationId, userId);
    return { data: this.present(result.lead) };
  }

  @Get("assignment-settings")
  async getAssignmentSettings(@Req() request: HttpRequest) {
    const { organizationId } = this.context(request);
    const canManage = this.canManageAssignments(request);
    const canAssignTasks = hasWorkspaceModule(request, "tasks")
      && hasWorkspacePermission(request, "tasks.assign");
    const canViewAssignees = canManage || canAssignTasks;
    const [settings, memberships] = await Promise.all([
      this.prisma.organizationSettings.findUnique({
        where: { organizationId },
        select: { leadAutoAssignEnabled: true, leadAutoAssignUserIds: true },
      }),
      canViewAssignees
        ? this.prisma.membership.findMany({
          where: {
            organizationId,
            status: "ACTIVE",
            role: { notIn: ["OWNER", "READ_ONLY"] },
            user: { status: "ACTIVE" },
          },
          select: {
            userId: true,
            role: true,
            enabledModules: true,
            customRoleId: true,
            customRole: { select: { permissions: true } },
            user: { select: { name: true } },
          },
          orderBy: { createdAt: "asc" },
        })
        : Promise.resolve([]),
    ]);
    const members = memberships.filter(memberCanViewTasks);
    return {
      data: {
        canManage,
        canScheduleFieldWork: hasWorkspaceModule(request, "tasks")
          && hasWorkspacePermission(request, "tasks.create")
          && hasWorkspacePermission(request, "field_work.schedule"),
        canAssignTasks,
        enabled: settings?.leadAutoAssignEnabled ?? false,
        assigneeUserIds: canManage ? settings?.leadAutoAssignUserIds ?? [] : [],
        assignees: members.map(({ userId, user }) => ({ id: userId, name: user.name })),
      },
    };
  }

  @Patch("assignment-settings")
  async updateAssignmentSettings(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireAssignmentManager(request);
    const { organizationId } = this.context(request);
    if (typeof body?.enabled !== "boolean") throw this.invalid("enabled must be a boolean");
    const assigneeUserIds = this.userIds(body?.assigneeUserIds, "assigneeUserIds", 100);
    if (body.enabled && assigneeUserIds.length === 0) {
      throw this.invalid("Choose at least one team member for automatic assignment");
    }
    await this.requireActiveAssignees(organizationId, assigneeUserIds);
    const settings = await this.prisma.organizationSettings.upsert({
      where: { organizationId },
      create: {
        organizationId,
        leadAutoAssignEnabled: body.enabled,
        leadAutoAssignUserIds: assigneeUserIds,
        leadAutoAssignCursor: 0,
      },
      update: {
        leadAutoAssignEnabled: body.enabled,
        leadAutoAssignUserIds: assigneeUserIds,
        leadAutoAssignCursor: 0,
      },
      select: { leadAutoAssignEnabled: true, leadAutoAssignUserIds: true },
    });
    return { data: { enabled: settings.leadAutoAssignEnabled, assigneeUserIds: settings.leadAutoAssignUserIds } };
  }

  @Post("distribute")
  async distribute(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireAssignmentManager(request);
    const { organizationId } = this.context(request);
    const scope = this.enumValue(body?.scope, assignmentScopes, "scope");
    const assigneeUserIds = this.userIds(body?.assigneeUserIds, "assigneeUserIds", 100);
    if (assigneeUserIds.length === 0) throw this.invalid("Choose at least one team member");
    const leadIds = scope === "selected" ? this.userIds(body?.leadIds, "leadIds", 1000) : [];
    if (scope === "selected" && leadIds.length === 0) throw this.invalid("Choose at least one lead");
    const result = await this.prisma.$transaction(async (tx) => {
      await this.requireActiveAssignees(organizationId, assigneeUserIds, tx);
      const leads = await tx.lead.findMany({
        where: {
          organizationId,
          archivedAt: null,
          ...(scope === "selected" ? { id: { in: leadIds } } : {}),
        },
        select: { id: true, ownerUserId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (scope === "selected" && leads.length !== leadIds.length) {
        throw new NotFoundException({ code: "not_found", message: "One or more selected leads are not active in this organization" });
      }
      const assignedIds = new Map(assigneeUserIds.map((id) => [id, [] as string[]]));
      leads.forEach(({ id }, index) => {
        const userId = assigneeUserIds[index % assigneeUserIds.length];
        const recipientLeadIds = userId ? assignedIds.get(userId) : undefined;
        if (!recipientLeadIds) throw this.invalid("Could not determine a lead recipient");
        recipientLeadIds.push(id);
      });
      for (const [userId, ids] of assignedIds) {
        for (let offset = 0; offset < ids.length; offset += 500) {
          await tx.lead.updateMany({
            where: { organizationId, archivedAt: null, id: { in: ids.slice(offset, offset + 500) } },
            data: { ownerUserId: userId },
          });
        }
      }
      if (leads.length) {
        const ownerByLeadId = new Map(leads.map((lead) => [lead.id, lead.ownerUserId]));
        const history = [...assignedIds.entries()].flatMap(([ownerUserId, ids]) => ids
          .filter((leadId) => ownerByLeadId.get(leadId) !== ownerUserId)
          .map((leadId) => ({
            organizationId,
            leadId,
            fromUserId: ownerByLeadId.get(leadId) ?? null,
            toUserId: ownerUserId,
            actorUserId: this.context(request).userId,
          })));
        if (history.length) await tx.leadAssignmentHistory.createMany({ data: history });
      }
      return leads.length;
    });
    return { data: { assignedCount: result, assigneeCount: assigneeUserIds.length } };
  }

  @Post("distribute/preview")
  async previewDistribution(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireAssignmentManager(request);
    const { organizationId } = this.context(request);
    const scope = this.enumValue(body?.scope, assignmentScopes, "scope");
    const assigneeUserIds = this.userIds(body?.assigneeUserIds, "assigneeUserIds", 100);
    if (assigneeUserIds.length === 0) throw this.invalid("Choose at least one team member");
    const leadIds = scope === "selected" ? this.userIds(body?.leadIds, "leadIds", 1000) : [];
    if (scope === "selected" && leadIds.length === 0) throw this.invalid("Choose at least one lead");
    await this.requireActiveAssignees(organizationId, assigneeUserIds);
    const leads = await this.prisma.lead.findMany({
      where: {
        organizationId,
        archivedAt: null,
        ...(scope === "selected" ? { id: { in: leadIds } } : {}),
      },
      select: {
        id: true,
        name: true,
        owner: { select: { user: { select: { name: true } } } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 10_001,
    });
    if (leads.length > 10_000) {
      throw new PayloadTooLargeException({ code: "assignment_preview_too_large", message: "Select a smaller group of leads to preview distribution" });
    }
    if (scope === "selected" && leads.length !== leadIds.length) {
      throw new NotFoundException({ code: "not_found", message: "One or more selected leads are not active in this organization" });
    }
    const members = await this.prisma.membership.findMany({
      where: { organizationId, userId: { in: assigneeUserIds }, status: "ACTIVE", user: { status: "ACTIVE" } },
      select: { userId: true, user: { select: { name: true } } },
    });
    const names = new Map(members.map(({ userId, user }) => [userId, user.name]));
    const assignments = leads.map((lead, index) => {
      const ownerUserId = assigneeUserIds[index % assigneeUserIds.length];
      if (!ownerUserId) throw this.invalid("Could not determine a lead recipient");
      return {
        leadId: lead.id,
        name: lead.name,
        currentOwner: lead.owner.user.name,
        ownerUserId,
        owner: names.get(ownerUserId) ?? "",
      };
    });
    return { data: { scope, assignedCount: assignments.length, assigneeCount: assigneeUserIds.length, assignments } };
  }

  @Patch("distribute")
  async applyDistribution(@Req() request: HttpRequest, @Body() body: Record<string, unknown>) {
    this.requireAssignmentManager(request);
    const { organizationId, userId } = this.context(request);
    const assignments = this.parseAssignments(body?.assignments);
    const assigneeUserIds = [...new Set(assignments.map(({ ownerUserId }) => ownerUserId))];
    const distributionCounts = new Map(assigneeUserIds.map((id) => [id, 0]));
    for (const { ownerUserId } of assignments) {
      distributionCounts.set(ownerUserId, (distributionCounts.get(ownerUserId) ?? 0) + 1);
    }
    const counts = [...distributionCounts.values()];
    if (Math.max(...counts) - Math.min(...counts) > 1) {
      throw this.invalid("Lead assignments must be split as evenly as possible across selected employees");
    }
    await this.requireActiveAssignees(organizationId, assigneeUserIds);
    await this.prisma.$transaction(async (transaction) => {
      const leads = await transaction.lead.findMany({
        where: { organizationId, archivedAt: null, id: { in: assignments.map(({ leadId }) => leadId) } },
        select: { id: true, ownerUserId: true },
      });
      if (leads.length !== assignments.length) {
        throw new NotFoundException({ code: "not_found", message: "One or more leads are no longer active in this organization" });
      }
      for (const assignment of assignments) {
        await transaction.lead.updateMany({
          where: { id: assignment.leadId, organizationId, archivedAt: null },
          data: { ownerUserId: assignment.ownerUserId },
        });
      }
      const currentOwners = new Map(leads.map((lead) => [lead.id, lead.ownerUserId]));
      const history = assignments.filter(({ leadId, ownerUserId }) => currentOwners.get(leadId) !== ownerUserId);
      if (history.length) await transaction.leadAssignmentHistory.createMany({
        data: history.map(({ leadId, ownerUserId }) => ({
          organizationId,
          leadId,
          fromUserId: currentOwners.get(leadId) ?? null,
          toUserId: ownerUserId,
          actorUserId: userId,
        })),
      });
      if (history.length) await transaction.auditLog.createMany({
        data: history.map(({ leadId }) => ({
          organizationId,
          actorUserId: userId,
          action: "UPDATE",
          resourceType: "lead_assignment",
          resourceId: leadId,
        })),
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { data: { assignedCount: assignments.length } };
  }

  @Get(":id/assignment-history")
  async assignmentHistory(@Req() request: HttpRequest, @Param("id") id: string) {
    requireWorkspacePermission(request, "leads.view");
    const { organizationId } = this.context(request);
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) },
      select: { id: true },
    });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    const history = await this.prisma.leadAssignmentHistory.findMany({
      where: { organizationId, leadId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      include: {
        actor: { include: { user: { select: { name: true } } } },
        recipient: { include: { user: { select: { name: true } } } },
      },
    });
    const previousIds = [...new Set(history.flatMap((entry) => entry.fromUserId ? [entry.fromUserId] : []))];
    const previousMembers = previousIds.length
      ? await this.prisma.membership.findMany({
        where: { organizationId, userId: { in: previousIds } },
        select: { userId: true, user: { select: { name: true } } },
      })
      : [];
    const previousNames = new Map(previousMembers.map(({ userId, user }) => [userId, user.name]));
    return { data: history.map((entry) => ({
      id: entry.id,
      fromUserId: entry.fromUserId,
      fromName: entry.fromUserId ? previousNames.get(entry.fromUserId) ?? "Former member" : null,
      toUserId: entry.toUserId,
      toName: entry.recipient.user.name,
      actorName: entry.actor.user.name,
      createdAt: entry.createdAt.toISOString(),
    })) };
  }

  @Post(":id/field-work")
  async scheduleFieldWork(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    requireWorkspaceModule(request, "tasks");
    requireWorkspacePermission(request, "tasks.create");
    requireWorkspacePermission(request, "field_work.schedule");
    const { organizationId, userId } = this.context(request);
    const categories = ["demo", "field_visit", "lead_verification", "customer_meeting"] as const;
    const category = this.enumValue(body?.category, categories, "category");
    const title = this.requiredText(body?.title, "title", 160);
    const dueAt = this.optionalDate(body?.dueAt, "dueAt");
    if (!dueAt) throw this.invalid("dueAt is required for scheduled field work");
    const durationMinutes = body?.durationMinutes === undefined
      ? 60
      : this.integer(body.durationMinutes, "durationMinutes", 5, 480);
    const meetingType = this.optionalText(body?.meetingType, "meetingType", 64);
    const location = this.optionalText(body?.location, "location", 500);
    const description = this.optionalText(body?.description, "description", 5000);
    const priority = this.enumValue(body?.priority ?? "normal", ["low", "normal", "high"] as const, "priority");
    const assignedToUserId = body?.assignedToUserId === undefined
      ? userId
      : this.uuid(body.assignedToUserId, "assignedToUserId");
    if (assignedToUserId !== userId) requireWorkspacePermission(request, "tasks.assign");

    const result = await this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { id, organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) },
        select: { id: true, name: true },
      });
      if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      const assignee = await tx.membership.findFirst({
        where: {
          organizationId,
          userId: assignedToUserId,
          status: "ACTIVE",
          user: { status: "ACTIVE" },
        },
        select: {
          userId: true,
          role: true,
          enabledModules: true,
          customRoleId: true,
          customRole: { select: { permissions: true } },
        },
      });
      if (!assignee || !memberCanViewTasks(assignee)) {
        throw this.invalid("assignedToUserId must be an active member with Tasks access");
      }

      const taskStage = (await ensureTaskStages(tx, organizationId)).find(({ status }) => status === "OPEN");
      if (!taskStage) throw new ConflictException({ code: "task_stages_missing", message: "Create a task stage before scheduling field work." });
      const task = await tx.task.create({
        data: {
          organizationId,
          stageId: taskStage.id,
          category: category.toUpperCase() as "DEMO" | "FIELD_VISIT" | "LEAD_VERIFICATION" | "CUSTOMER_MEETING",
          title: `${category === "demo" ? "Prepare and complete demo" : "Complete field work"}: ${title}`.slice(0, 160),
          description,
          status: "OPEN",
          priority: priority.toUpperCase() as "LOW" | "NORMAL" | "HIGH",
          dueAt,
          assignedToUserId,
          relatedToType: "LEAD",
          relatedToId: id,
          createdByUserId: userId,
        },
        select: { id: true, status: true },
      });
      const activity = await tx.activity.create({
        data: {
          organizationId,
          type: "MEETING",
          category: category.toUpperCase() as "DEMO" | "FIELD_VISIT" | "LEAD_VERIFICATION" | "CUSTOMER_MEETING",
          title,
          description,
          status: "OPEN",
          priority: priority.toUpperCase() as "LOW" | "NORMAL" | "HIGH",
          dueAt,
          durationMinutes,
          meetingType,
          location,
          linkedTaskId: task.id,
          assignedToUserId,
          relatedToType: "LEAD",
          relatedToId: id,
          createdByUserId: userId,
        },
        select: { id: true },
      });
      await tx.taskHistory.create({
        data: { organizationId, taskId: task.id, actorUserId: userId, action: "created", toValue: task.status.toLowerCase() },
      });
      await tx.taskHistory.create({
        data: { organizationId, taskId: task.id, actorUserId: userId, action: "scheduled", toValue: dueAt.toISOString() },
      });
      if (category === "demo") {
        const updatedLead = await tx.lead.updateMany({
          where: { id, organizationId, archivedAt: null },
          data: { demoType: meetingType ?? "Demo", demoAt: dueAt },
        });
        if (!updatedLead.count) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      }
      if (assignedToUserId !== userId) {
        await tx.notification.create({
          data: {
            organizationId,
            recipientUserId: assignedToUserId,
            taskId: task.id,
            type: "ACTIVITY_ASSIGNED",
            title: "Field work assigned to you",
            body: title,
          },
        });
      }
      await tx.auditLog.create({
        data: { organizationId, actorUserId: userId, action: "CREATE", resourceType: "lead_field_work", resourceId: activity.id },
      });
      return { activityId: activity.id, taskId: task.id };
    });
    return { data: result };
  }

  @Get(":id")
  async get(@Req() request: HttpRequest, @Param("id") id: string) {
    requireWorkspacePermission(request, "leads.view");
    const organizationId = this.organizationId(request);
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) },
      include: {
        owner: { include: { user: { select: { name: true } } } },
        calls: { orderBy: { calledAt: "desc" }, take: 30, include: { logger: { include: { user: { select: { name: true } } } } } },
        conversion: { include: { company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true, email: true } }, deal: { select: { id: true, name: true } } } },
      },
    });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    const activities = await this.prisma.activity.findMany({
      where: { organizationId, relatedToType: "LEAD", relatedToId: id, archivedAt: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      include: {
        creator: { include: { user: { select: { name: true } } } },
        assignee: { include: { user: { select: { name: true } } } },
        leadCall: { select: { callStatus: true, durationSeconds: true, customerResponse: true, nextAction: true, followUpAt: true } },
      },
    });
    const visibleActivities = activities.filter((activity) => {
      const isFieldWork = ["DEMO", "FIELD_VISIT", "LEAD_VERIFICATION", "CUSTOMER_MEETING"].includes(activity.category ?? "");
      if (activity.type === "TASK") return false;
      if (isFieldWork) {
        return hasWorkspaceModule(request, "tasks") && hasWorkspacePermission(request, "field_work.view");
      }
      return hasWorkspaceModule(request, "activities") && hasWorkspacePermission(request, "activities.view");
    });
    return { data: { ...this.present(lead), conversion: lead.conversion ? {
      id: lead.conversion.id,
      convertedAt: lead.conversion.convertedAt.toISOString(),
      company: lead.conversion.company,
      contact: lead.conversion.contact,
      deal: lead.conversion.deal,
    } : null, activities: visibleActivities.map((activity) => ({
      id: activity.id,
      type: activity.type.toLowerCase(),
      category: activity.category?.toLowerCase() ?? null,
      title: activity.title,
      description: activity.description,
      status: activity.status.toLowerCase(),
      priority: activity.priority.toLowerCase(),
      dueAt: activity.dueAt?.toISOString() ?? null,
      durationMinutes: activity.durationMinutes,
      meetingType: activity.meetingType,
      location: activity.location,
      linkedTaskId: activity.linkedTaskId,
      createdAt: activity.createdAt.toISOString(),
      createdBy: activity.creator.user.name,
      assignedTo: activity.assignee?.user.name ?? null,
      call: activity.leadCall ? {
        status: activity.leadCall.callStatus,
        durationSeconds: activity.leadCall.durationSeconds,
        customerResponse: activity.leadCall.customerResponse,
        nextAction: activity.leadCall.nextAction,
        followUpAt: activity.leadCall.followUpAt?.toISOString() ?? null,
      } : null,
    })) } };
  }

  @Get(":id/conversion-options")
  async conversionOptions(@Req() request: HttpRequest, @Param("id") id: string, @Query("q") query?: string) {
    requireWorkspacePermission(request, "leads.view");
    const { organizationId } = this.context(request);
    if (!request.enabledModules?.includes("companies") || !request.enabledModules.includes("contacts")) {
      throw new ForbiddenException({ code: "module_disabled", message: "Company and Contact modules must be enabled to convert a lead." });
    }
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) },
      select: { id: true },
    });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    if (query && query.length > 120) throw this.invalid("q must be at most 120 characters");
    const normalizedQuery = query?.trim();
    const [companies, contacts] = await Promise.all([
      this.prisma.company.findMany({
        where: { organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}), ...(normalizedQuery ? { name: { contains: normalizedQuery, mode: "insensitive" } } : {}) },
        orderBy: { name: "asc" }, take: 50, select: { id: true, name: true },
      }),
      this.prisma.contact.findMany({
        where: { organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}), ...(normalizedQuery ? { OR: [ { name: { contains: normalizedQuery, mode: "insensitive" } }, { email: { contains: normalizedQuery, mode: "insensitive" } } ] } : {}) },
        orderBy: { name: "asc" }, take: 50, select: { id: true, name: true, email: true },
      }),
    ]);
    return { data: { companies, contacts, canCreateDeal: request.enabledModules?.includes("deals") ?? false } };
  }

  @Post(":id/convert")
  async convert(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requireLeadPermission(request, "update");
    const { organizationId, userId } = this.context(request);
    if (!request.enabledModules?.includes("companies") || !request.enabledModules.includes("contacts")) {
      throw new ForbiddenException({ code: "module_disabled", message: "Company and Contact modules must be enabled to convert a lead." });
    }
    const companyId = body?.companyId === undefined || body.companyId === null || body.companyId === "" ? null : this.uuid(body.companyId, "companyId");
    const contactId = body?.contactId === undefined || body.contactId === null || body.contactId === "" ? null : this.uuid(body.contactId, "contactId");
    const createDeal = body?.createDeal === true;
    if (createDeal && !request.enabledModules.includes("deals")) throw new ForbiddenException({ code: "module_disabled", message: "The Deals module is not enabled for this workspace." });
    const leadFilter = assignedOwnerFilter(request);

    const conversion = await this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { id, organizationId, archivedAt: null, ...(leadFilter ? { ownerUserId: leadFilter } : {}) },
      });
      if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      const prior = await tx.leadConversion.findUnique({
        where: { organizationId_leadId: { organizationId, leadId: id } },
        include: { company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true, email: true } }, deal: { select: { id: true, name: true } } },
      });
      if (prior) return { record: prior, alreadyConverted: true };

      const existingCompany = companyId
        ? await tx.company.findFirst({ where: { id: companyId, organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) } })
        : null;
      if (companyId && !existingCompany) throw new NotFoundException({ code: "not_found", message: "Company not found" });
      if (!companyId) {
        const duplicateCompanies = await tx.company.findMany({
          where: { organizationId, archivedAt: null, name: { equals: lead.company, mode: "insensitive" }, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) },
          take: 10, select: { id: true, name: true },
        });
        if (duplicateCompanies.length) throw new ConflictException({ code: "duplicate_company", message: "A company with this name already exists in this workspace. Select it to continue.", details: { companies: duplicateCompanies } });
      }
      const company = existingCompany ?? await tx.company.create({
        data: { organizationId, name: lead.company, phone: lead.phone, ownerUserId: lead.ownerUserId, createdByUserId: userId },
        select: { id: true, name: true },
      });

      const existingContact = contactId
        ? await tx.contact.findFirst({ where: { id: contactId, organizationId, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) }, select: { id: true, name: true, email: true, companyId: true } })
        : null;
      if (contactId && !existingContact) throw new NotFoundException({ code: "not_found", message: "Contact not found" });
      if (existingContact?.companyId && existingContact.companyId !== company.id) throw new ConflictException({ code: "contact_company_conflict", message: "The selected contact is already linked to a different company in this workspace." });
      if (!contactId && !lead.email) throw new BadRequestException({ code: "lead_email_required", message: "Add an email to the lead or select an existing contact before converting." });
      if (!contactId) {
        const duplicateContact = await tx.contact.findFirst({
          where: { organizationId, email: { equals: lead.email!, mode: "insensitive" }, archivedAt: null, ...(assignedOwnerFilter(request) ? { ownerUserId: assignedOwnerFilter(request) } : {}) },
          select: { id: true, name: true, email: true },
        });
        if (duplicateContact) throw new ConflictException({ code: "duplicate_contact", message: "A contact with this email already exists in this workspace. Select it to continue.", details: { contacts: [duplicateContact] } });
      }
      const contact = existingContact ?? await tx.contact.create({
        data: { organizationId, companyId: company.id, name: lead.name, email: lead.email!, phone: lead.phone, company: company.name, ownerUserId: lead.ownerUserId, createdByUserId: userId },
        select: { id: true, name: true, email: true },
      });
      if (existingContact && !existingContact.companyId) await tx.contact.update({ where: { organizationId_id: { organizationId, id: existingContact.id } }, data: { companyId: company.id, company: company.name } });

      let deal: { id: string; name: string } | null = null;
      if (createDeal) {
        const pipeline = await tx.pipeline.findFirst({ where: { organizationId }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], include: { stages: { orderBy: { position: "asc" }, take: 1, select: { id: true } } } });
        const stageId = pipeline?.stages[0]?.id;
        if (!pipeline || !stageId) throw new BadRequestException({ code: "pipeline_required", message: "Create a pipeline stage before adding a deal from this lead." });
        const dealName = `${lead.company} opportunity`.slice(0, 160);
        deal = await tx.deal.create({
          data: { organizationId, name: dealName, companyId: company.id, pipelineId: pipeline.id, stageId, ownerUserId: lead.ownerUserId, createdByUserId: userId },
          select: { id: true, name: true },
        });
      }

      const record = await tx.leadConversion.create({
        data: { organizationId, leadId: id, companyId: company.id, contactId: contact.id, ...(deal ? { dealId: deal.id } : {}), convertedByUserId: userId },
        include: { company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true, email: true } }, deal: { select: { id: true, name: true } } },
      });
      await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "UPDATE", resourceType: "lead_conversion", resourceId: id } });
      return { record, alreadyConverted: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { data: {
      id: conversion.record.id,
      convertedAt: conversion.record.convertedAt.toISOString(),
      company: conversion.record.company,
      contact: conversion.record.contact,
      deal: conversion.record.deal,
      alreadyConverted: conversion.alreadyConverted,
    } };
  }

  @Patch(":id")
  async update(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requireLeadPermission(request, "update");
    const { organizationId, userId } = this.context(request);
    const patch: { name?: string; company?: string; source?: DbLeadSource; status?: string; phone?: string | null; email?: string | null; state?: string | null; city?: string | null; address?: string | null; staffCount?: number | null; productRequirement?: string | null; demoType?: string | null; demoAt?: Date | null; remarks?: string | null; followUpAt?: Date | null } = {};
    if ("name" in (body ?? {})) patch.name = this.requiredText(body.name, "name", 120);
    if ("company" in (body ?? {})) patch.company = this.requiredText(body.company, "company", 160);
    if ("source" in (body ?? {})) patch.source = sourceToDatabase[this.enumValue(body.source, sources, "source")];
    if ("status" in (body ?? {})) patch.status = this.normalizeLeadStatus(body.status);
    for (const field of ["phone", "email", "state", "city", "address", "productRequirement", "demoType", "remarks"] as const) {
      if (field in (body ?? {})) patch[field] = this.optionalText(body[field], field, field === "address" || field === "productRequirement" || field === "remarks" ? 4000 : 254);
    }
    if ("staffCount" in (body ?? {})) patch.staffCount = body.staffCount === null || body.staffCount === "" ? null : this.integer(body.staffCount, "staffCount", 0, 100000);
    if ("demoAt" in (body ?? {})) patch.demoAt = this.optionalDate(body.demoAt, "demoAt");
    if ("followUpAt" in (body ?? {})) patch.followUpAt = this.optionalDate(body.followUpAt, "followUpAt");
    if (Object.keys(patch).length === 0) throw new BadRequestException({ code: "validation_error", message: "Provide at least one editable lead field" });
    const ownerUserId = assignedOwnerFilter(request);
    const result = await this.prisma.$transaction(async (tx) => {
      const where = { id, organizationId, archivedAt: null, ...(ownerUserId ? { ownerUserId } : {}) };
      const before = await tx.lead.findFirst({ where });
      if (!before) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      const result = await tx.lead.updateMany({ where, data: patch });
      if (result.count === 0) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      const updatedLead = await tx.lead.findFirst({
        where,
        include: { owner: { include: { user: { select: { name: true } } } } },
      });
      if (!updatedLead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
      if (patch.status && before.status !== patch.status) {
        const generatedTaskIds = await this.automations.runForLead(tx, {
          organizationId,
          actorUserId: userId,
          leadId: updatedLead.id,
          leadName: updatedLead.name,
          leadOwnerUserId: updatedLead.ownerUserId,
          status: this.normalizeLeadStatus(updatedLead.status),
          event: "lead_status_changed",
        });
        return { lead: updatedLead, generatedTaskIds: generatedTaskIds ?? [] };
      }
      return { lead: updatedLead, generatedTaskIds: [] as string[] };
    });
    await this.auditGeneratedTasks(result.generatedTaskIds, organizationId, userId);
    return { data: this.present(result.lead) };
  }

  @Post(":id/calls")
  async logCall(@Req() request: HttpRequest, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    this.requireLeadPermission(request, "update");
    const { organizationId, userId } = this.context(request);
    const callStatuses = ["connected", "no_answer", "busy", "callback", "not_interested"] as const;
    const callStatus = this.enumValue(body?.callStatus, callStatuses, "callStatus");
    const durationSeconds = body?.durationSeconds === null || body?.durationSeconds === "" ? null : this.integer(body?.durationSeconds, "durationSeconds", 0, 86400);
    const customerResponse = this.optionalText(body?.customerResponse, "customerResponse", 4000);
    const nextAction = this.optionalText(body?.nextAction, "nextAction", 2000);
    const followUpAt = this.optionalDate(body?.followUpAt, "followUpAt");
    const ownerUserId = assignedOwnerFilter(request);
    const lead = await this.prisma.lead.findFirst({ where: { id, organizationId, archivedAt: null, ...(ownerUserId ? { ownerUserId } : {}) }, select: { id: true, name: true } });
    if (!lead) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    const call = await this.prisma.$transaction(async (tx) => {
      const calledAt = new Date();
      const activity = await tx.activity.create({ data: {
        organizationId,
        type: "CALL",
        title: `Call with ${lead.name}`.slice(0, 160),
        description: [
          `Call status: ${callStatus.replaceAll("_", " ")}`,
          durationSeconds !== null ? `Duration: ${durationSeconds} seconds` : null,
          customerResponse ? `Customer response: ${customerResponse}` : null,
          nextAction ? `Next action: ${nextAction}` : null,
        ].filter(Boolean).join("\n"),
        status: "COMPLETED",
        priority: "NORMAL",
        dueAt: calledAt,
        completedAt: calledAt,
        assignedToUserId: userId,
        relatedToType: "LEAD",
        relatedToId: id,
        createdByUserId: userId,
        createdAt: calledAt,
        updatedAt: calledAt,
      } });
      const created = await tx.leadCall.create({ data: { organizationId, leadId: id, loggedByUserId: userId, activityId: activity.id, callStatus, durationSeconds, customerResponse, nextAction, followUpAt, calledAt }, include: { logger: { include: { user: { select: { name: true } } } } } });
      if (followUpAt) await tx.lead.updateMany({ where: { id, organizationId, archivedAt: null, ...(ownerUserId ? { ownerUserId } : {}) }, data: { followUpAt } });
      await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "CREATE", resourceType: "lead_call", resourceId: created.id } });
      return { ...created, activity };
    });
    return { data: {
      id: call.id,
      callStatus: call.callStatus,
      durationSeconds: call.durationSeconds,
      customerResponse: call.customerResponse,
      nextAction: call.nextAction,
      followUpAt: call.followUpAt?.toISOString() ?? null,
      calledAt: call.calledAt.toISOString(),
      loggedBy: call.logger.user.name,
      activity: {
        id: call.activity.id,
        type: call.activity.type.toLowerCase(),
        title: call.activity.title,
        description: call.activity.description,
        status: call.activity.status.toLowerCase(),
        priority: call.activity.priority.toLowerCase(),
        dueAt: call.activity.dueAt?.toISOString() ?? null,
        createdAt: call.activity.createdAt.toISOString(),
        createdBy: call.logger.user.name,
        assignedTo: call.logger.user.name,
      },
    } };
  }

  private async auditGeneratedTasks(taskIds: string[], organizationId: string, actorUserId: string) {
    for (const resourceId of taskIds) {
      try {
        await this.prisma.auditLog.create({
          data: { organizationId, actorUserId, action: "CREATE", resourceType: "task", resourceId },
        });
      } catch (cause) {
        this.logger.error("Could not persist audit event for automation-generated task", cause instanceof Error ? cause.stack : undefined);
      }
    }
  }

  private async nextLeadOwner(tx: Prisma.TransactionClient, organizationId: string, defaultUserId: string) {
    const settings = await tx.organizationSettings.findUnique({
      where: { organizationId },
      select: { leadAutoAssignEnabled: true, leadAutoAssignUserIds: true },
    });
    if (!settings?.leadAutoAssignEnabled) return defaultUserId;
    if (settings.leadAutoAssignUserIds.length === 0) {
      throw new BadRequestException({ code: "validation_error", message: "No team members are configured for automatic lead assignment" });
    }
    const eligibleMembers = await tx.membership.findMany({
      where: {
        organizationId,
        userId: { in: settings.leadAutoAssignUserIds },
        status: "ACTIVE",
        role: { notIn: ["OWNER", "READ_ONLY"] },
        user: { status: "ACTIVE" },
      },
      select: { userId: true },
    });
    const eligibleUserIds = settings.leadAutoAssignUserIds.filter((id) =>
      eligibleMembers.some((member) => member.userId === id),
    );
    if (eligibleUserIds.length === 0) {
      throw new BadRequestException({ code: "validation_error", message: "No active team members are configured for automatic lead assignment" });
    }
    const cursor = await tx.organizationSettings.update({
      where: { organizationId },
      data: { leadAutoAssignCursor: { increment: 1 } },
      select: { leadAutoAssignCursor: true },
    });
    const ownerUserId = eligibleUserIds[(cursor.leadAutoAssignCursor - 1) % eligibleUserIds.length];
    if (!ownerUserId) throw new BadRequestException({ code: "validation_error", message: "Could not determine the next lead owner" });
    return ownerUserId;
  }

  private parseLeadImportRows(value: unknown): LeadImportRow[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 500) {
      throw this.invalid("Import between 1 and 500 leads at a time");
    }
    return value.map((value, index) => {
      const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
      const name = typeof row.name === "string" ? row.name.trim() : "";
      const company = typeof row.company === "string" ? row.company.trim() : "";
      const sourceInput = typeof row.source === "string" && row.source.trim() ? row.source.trim().toLowerCase() : "website";
      const normalizedSource = sourceInput.replace(/[\s-]+/g, "_");
      const sourceValue = sources.includes(normalizedSource as LeadSourceValue)
        ? normalizedSource as LeadSourceValue
        : this.sourceFromAttribution(sourceInput);
      const rawStatus = typeof row.status === "string" && row.status.trim() ? row.status : "new";
      let statusValue = "new";
      const errors: string[] = [];
      if (!name || name.length > 120) errors.push("Name is required and must be at most 120 characters.");
      if (!company || company.length > 160) errors.push("Company is required and must be at most 160 characters.");
      if (!sourceValue) errors.push("Source must be Facebook, Instagram, Meta Ads, Google, LinkedIn, referral, website, or other.");
      try {
        statusValue = this.normalizeLeadStatus(rawStatus);
      } catch {
        errors.push("Status is required and must be at most 48 characters.");
      }
      return {
        row: index + 2,
        name,
        company,
        source: sourceValue ?? "website",
        status: statusValue,
        errors,
      };
    });
  }

  private async validateLeadImport(
    organizationId: string,
    rows: LeadImportRow[],
    db: Pick<Prisma.TransactionClient, "lead">,
  ) {
    const keyFor = (name: string, company: string) => `${name.trim().toLocaleLowerCase()}\u0000${company.trim().toLocaleLowerCase()}`;
    const seen = new Map<string, LeadImportRow[]>();
    for (const row of rows) {
      const key = keyFor(row.name, row.company);
      if (!row.name || !row.company) continue;
      seen.set(key, [...(seen.get(key) ?? []), row]);
    }
    for (const duplicates of seen.values()) {
      if (duplicates.length > 1) duplicates.forEach((row) => row.errors.push("This lead is duplicated in the import file."));
    }
    const validRows = rows.filter(({ errors }) => errors.length === 0);
    if (!validRows.length) return rows;
    const existing = await db.lead.findMany({
      where: {
        organizationId,
        archivedAt: null,
        OR: validRows.map(({ name, company }) => ({
          name: { equals: name, mode: "insensitive" as const },
          company: { equals: company, mode: "insensitive" as const },
        })),
      },
      select: { name: true, company: true },
    });
    const existingKeys = new Set(existing.map(({ name, company }) => keyFor(name, company)));
    for (const row of validRows) {
      if (existingKeys.has(keyFor(row.name, row.company))) {
        row.errors.push("A lead with this name and company already exists in this workspace.");
      }
    }
    return rows;
  }

  private parseAssignments(value: unknown): LeadAssignment[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 10_000) {
      throw this.invalid("Assignments must contain between 1 and 10,000 leads");
    }
    const assignments = value.map((value) => {
      const assignment = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
      if (
        typeof assignment.leadId !== "string" || !uuidPattern.test(assignment.leadId) ||
        typeof assignment.ownerUserId !== "string" || !uuidPattern.test(assignment.ownerUserId)
      ) {
        throw this.invalid("Every assignment requires valid lead and employee IDs");
      }
      return { leadId: assignment.leadId, ownerUserId: assignment.ownerUserId };
    });
    if (new Set(assignments.map(({ leadId }) => leadId)).size !== assignments.length) {
      throw this.invalid("A lead can only appear once in the proposed assignments");
    }
    return assignments;
  }

  @Delete(":id")
  async archive(@Req() request: HttpRequest, @Param("id") id: string) {
    requireWorkspacePermission(request, "leads.archive");
    if (!request.workspacePermissions) requireRecordArchive(request);
    const organizationId = this.organizationId(request);
    const result = await this.prisma.lead.updateMany({
      where: { id, organizationId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (result.count === 0) throw new NotFoundException({ code: "not_found", message: "Lead not found" });
    return { ok: true };
  }

  private present(lead: { id: string; name: string; company: string; source: string; status: string; createdAt: Date; updatedAt: Date; ownerUserId: string; phone?: string | null; email?: string | null; state?: string | null; city?: string | null; address?: string | null; staffCount?: number | null; productRequirement?: string | null; demoType?: string | null; demoAt?: Date | null; remarks?: string | null; followUpAt?: Date | null; owner: { role: string; user: { name: string } }; calls?: { id: string; callStatus: string; durationSeconds: number | null; customerResponse: string | null; nextAction: string | null; followUpAt: Date | null; calledAt: Date; logger: { user: { name: string } } }[] }) {
    return {
      id: lead.id,
      name: lead.name,
      company: lead.company,
      source: lead.source.toLowerCase(),
      status: lead.status.toLowerCase(),
      owner: lead.owner.user.name,
      ownerRole: lead.owner.role.toLowerCase(),
      ownerUserId: lead.ownerUserId,
      phone: lead.phone ?? "",
      email: lead.email ?? "",
      state: lead.state ?? "",
      city: lead.city ?? "",
      address: lead.address ?? "",
      staffCount: lead.staffCount,
      productRequirement: lead.productRequirement ?? "",
      demoType: lead.demoType ?? "",
      demoAt: lead.demoAt?.toISOString() ?? null,
      remarks: lead.remarks ?? "",
      followUpAt: lead.followUpAt?.toISOString() ?? null,
      calls: lead.calls?.map((call) => ({ id: call.id, callStatus: call.callStatus, durationSeconds: call.durationSeconds, customerResponse: call.customerResponse, nextAction: call.nextAction, followUpAt: call.followUpAt?.toISOString() ?? null, calledAt: call.calledAt.toISOString(), loggedBy: call.logger.user.name })) ?? [],
      createdAt: lead.createdAt.toISOString(),
      updatedAt: lead.updatedAt.toISOString(),
    };
  }

  private optionalText(value: unknown, field: string, maximum: number): string | null {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value !== "string" || value.trim().length > maximum) throw this.invalid(`${field} must be at most ${maximum} characters`);
    return value.trim();
  }

  private phoneDigits(value: string) {
    return value.replace(/\D/g, "");
  }

  private uuid(value: unknown, field: string) {
    if (typeof value !== "string" || !uuidPattern.test(value)) throw this.invalid(`${field} must be a valid identifier`);
    return value;
  }

  private optionalDate(value: unknown, field: string): Date | null {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw this.invalid(`${field} must be a valid date and time`);
    return new Date(value);
  }

  private integer(value: unknown, field: string, minimum: number, maximum: number): number {
    const parsed = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) throw this.invalid(`${field} must be a whole number between ${minimum} and ${maximum}`);
    return parsed;
  }

  private context(request: HttpRequest) {
    if (!request.orgId || !request.userId) throw new UnauthorizedException({ code: "unauthorized", message: "Authenticated organization context required" });
    return { organizationId: request.orgId, userId: request.userId };
  }

  private organizationId(request: HttpRequest) {
    return this.context(request).organizationId;
  }

  private canManageAssignments(request: HttpRequest) {
    return hasWorkspacePermission(request, "leads.assign");
  }

  private requireAssignmentManager(request: HttpRequest) {
    requireWorkspacePermission(request, "leads.assign");
  }

  private requireLeadPermission(request: HttpRequest, action: "create" | "update") {
    requireWorkspacePermission(request, `leads.${action}`);
    if (!request.workspacePermissions) requireRecordWrite(request);
  }

  private userIds(value: unknown, field: string, maximum: number) {
    if (!Array.isArray(value) || value.length > maximum || value.some((id) => typeof id !== "string" || !uuidPattern.test(id))) {
      throw this.invalid(`${field} must contain at most ${maximum} valid IDs`);
    }
    return [...new Set(value as string[])];
  }

  private async requireActiveAssignees(
    organizationId: string,
    userIds: string[],
    db: Pick<PrismaService, "membership"> = this.prisma,
  ) {
    if (userIds.length === 0) return;
    const members = await db.membership.findMany({
      where: {
        organizationId,
        userId: { in: userIds },
        status: "ACTIVE",
        role: { notIn: ["OWNER", "READ_ONLY"] },
        user: { status: "ACTIVE" },
      },
      select: { userId: true },
    });
    if (members.length !== userIds.length) {
      throw this.invalid("Choose only active team members who can own leads");
    }
  }

  private requiredText(value: unknown, field: string, maxLength: number) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
      throw new BadRequestException({ code: "validation_error", message: `${field} is required and must be at most ${maxLength} characters` });
    }
    return value.trim();
  }

  private enumValue<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    if (typeof value !== "string" || !allowed.includes(value as T)) throw this.invalid(`Invalid ${field} value`);
    return value as T;
  }

  private resolveLeadSource(body: Record<string, unknown>): LeadSourceValue {
    const explicit = body.source;
    if (explicit !== undefined && explicit !== null && explicit !== "") {
      if (typeof explicit !== "string") throw this.invalid("Invalid source");
      const normalized = explicit.trim().toLowerCase().replace(/[\s-]+/g, "_");
      if (sources.includes(normalized as LeadSourceValue)) return normalized as LeadSourceValue;
      const inferred = this.sourceFromAttribution(explicit);
      if (inferred) return inferred;
      throw this.invalid("Source must be Facebook, Instagram, Meta Ads, Google, LinkedIn, referral, website, or other");
    }
    const utmSource = [body.utmSource, body.utm_source].find((value): value is string => typeof value === "string") ?? "";
    const utmMedium = typeof body.utmMedium === "string" ? body.utmMedium : typeof body.utm_medium === "string" ? body.utm_medium : "";
    if (/paid|cpc|ppc|paid_social/i.test(utmMedium) && /facebook|instagram|meta|(^|\W)fb($|\W)|(^|\W)ig($|\W)/i.test(utmSource)) return "meta_ads";
    const attribution = [utmSource, body.referrer, body.referrerUrl]
      .filter((value): value is string => typeof value === "string")
      .join(" ");
    return this.sourceFromAttribution(attribution) ?? "website";
  }

  private sourceFromAttribution(value: string): LeadSourceValue | undefined {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return undefined;
    if (/meta([ _-]?ads)?|facebook[ _-]?ads|instagram[ _-]?ads/.test(normalized)) return "meta_ads";
    if (/facebook|(^|\W)fb($|\W)|fbclid|l\.facebook\.com/.test(normalized)) return "facebook";
    if (/instagram|(^|\W)ig($|\W)|instagram\.com/.test(normalized)) return "instagram";
    if (/google|gclid|googleads|google\.com/.test(normalized)) return "google";
    if (/linkedin|lnkd\.in/.test(normalized)) return "linkedin";
    if (/referral|referred/.test(normalized)) return "referral";
    if (/website|web_site/.test(normalized)) return "website";
    return undefined;
  }

  private pagination(pageValue?: string, pageSizeValue?: string) {
    const page = pageValue === undefined ? 1 : Number(pageValue);
    const pageSize = pageSizeValue === undefined ? 25 : Number(pageSizeValue);
    if (!Number.isInteger(page) || page < 1) throw this.invalid("page must be a positive integer");
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw this.invalid("pageSize must be between 1 and 100");
    return { page, pageSize };
  }

  private dayBounds(now: Date, timeZone: string): [Date, Date, Date] {
    let formatter: Intl.DateTimeFormat;
    try { formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }); }
    catch { formatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric" }); }
    const values = (date: Date) => Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
    const current = values(now);
    const year = Number(current.year), month = Number(current.month), day = Number(current.day);
    const start = (offset: number) => {
      const targetDate = new Date(Date.UTC(year, month - 1, day + offset));
      const target = Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate());
      let guess = target;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const local = values(new Date(guess));
        const represented = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day));
        const adjustment = target - represented;
        guess += adjustment;
        if (adjustment === 0) break;
      }
      return new Date(guess);
    };
    return [start(0), start(1), start(2)];
  }

  private invalid(message: string) {
    return new BadRequestException({ code: "validation_error", message });
  }

  private normalizeLeadStatus(value: unknown) {
    if (typeof value !== "string") throw this.invalid("Status must be text no longer than 48 characters");
    const normalized = value.trim().replace(/\s+/g, " ").toLowerCase();
    if (!normalized || normalized.length > 48 || /[\u0000-\u001f\u007f]/.test(normalized)) {
      throw this.invalid("Status must be text no longer than 48 characters");
    }
    return normalized;
  }

  private prismaCode(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
  }
}
