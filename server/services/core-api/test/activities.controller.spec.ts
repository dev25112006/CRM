import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ActivitiesController } from "../src/activities/activities.controller.js";
import type { HttpRequest } from "../src/common/http.types.js";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const recordId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const request = (
  role: "owner" | "admin" | "sales_manager" | "sales_rep" | "read_only" = "owner",
  enabledModules?: string[],
  workspacePermissions?: HttpRequest["workspacePermissions"],
) => ({
  userId,
  orgId: organizationId,
  organizationRole: role,
  ...(enabledModules ? { enabledModules } : {}),
  ...(workspacePermissions ? { workspacePermissions } : {}),
  headers: {},
  params: {},
  path: "/api/v1/activities",
});

const activity = (overrides: Record<string, unknown> = {}) => ({
  id: recordId,
  organizationId,
  type: "CALL",
  category: null,
  title: "Follow up",
  description: null,
  status: "OPEN",
  priority: "NORMAL",
  dueAt: null,
  completedAt: null,
  assignedToUserId: userId,
  relatedToType: null,
  relatedToId: null,
  createdByUserId: userId,
  createdAt: new Date("2026-10-28T10:00:00.000Z"),
  updatedAt: new Date("2026-10-28T10:00:00.000Z"),
  assignee: { user: { id: userId, name: "Alex Morgan" } },
  creator: { user: { id: userId, name: "Alex Morgan" } },
  ...overrides,
});

describe("ActivitiesController", () => {
  it("scopes lists, filters, sorts, and paginates by verified organization", async () => {
    let where: Record<string, unknown> | undefined;
    const prisma = {
      activity: {
        count: async (args: { where: Record<string, unknown> }) => { where = args.where; return 0; },
        findMany: async (args: { where: Record<string, unknown> }) => { where = args.where; return []; },
      },
    };
    const controller = new ActivitiesController(prisma as never);
    const result = await controller.list(
      request(),
      "follow",
      "meeting",
      "open",
      "high",
      undefined,
      undefined,
      undefined,
      "2",
      "10",
      "dueAt",
      "desc",
      "2026-10-25T00:00:00.000Z",
      "2026-10-30T00:00:00.000Z",
      "demo",
    );

    assert.equal(where?.organizationId, organizationId);
    assert.equal(where?.archivedAt, null);
    assert.equal(where?.category, "DEMO");
    const dueAt = where?.dueAt as { gte: Date; lte: Date };
    assert.equal(dueAt.gte.toISOString(), "2026-10-25T00:00:00.000Z");
    assert.equal(dueAt.lte.toISOString(), "2026-10-30T00:00:00.000Z");
    assert.deepEqual(where?.OR, [
      { title: { contains: "follow", mode: "insensitive" } },
      { description: { contains: "follow", mode: "insensitive" } },
    ]);
    assert.equal(result.meta.page, 2);
    assert.equal(result.meta.pageSize, 10);
    assert.equal(result.meta.total, 0);
  });

  it("requires Activities access and excludes legacy task rows from the activity list", async () => {
    let activitiesWhere: Record<string, unknown> | undefined;
    const controller = new ActivitiesController({
      activity: {
        count: async ({ where }: { where: Record<string, unknown> }) => { activitiesWhere = where; return 0; },
        findMany: async ({ where }: { where: Record<string, unknown> }) => { activitiesWhere = where; return []; },
      },
    } as never);

    await assert.rejects(controller.list(request("owner", ["tasks"])), ForbiddenException);

    await controller.list(request("owner", ["activities"]));
    assert.deepEqual(activitiesWhere?.type, { not: "TASK" });
  });

  it("does not expose legacy task records through the Activities API", async () => {
    const controller = new ActivitiesController({
      activity: { findFirst: async () => activity({ type: "TASK" }) },
    } as never);

    await assert.rejects(controller.get(request("owner", ["activities"]), recordId), NotFoundException);
  });

  it("hides field-work meetings from members without field-work view permission", async () => {
    let where: Record<string, unknown> | undefined;
    const controller = new ActivitiesController({
      activity: {
        count: async ({ where: value }: { where: Record<string, unknown> }) => { where = value; return 0; },
        findMany: async ({ where: value }: { where: Record<string, unknown> }) => { where = value; return []; },
      },
    } as never);

    await controller.list(request("sales_rep", ["tasks", "activities"], ["tasks.view", "activities.view"]));

    assert.deepEqual(where?.type, { not: "TASK" });
    assert.ok(Array.isArray(where?.AND));
  });

  it("limits sales representative reads to assigned activities", async () => {
    let listWhere: Record<string, unknown> | undefined;
    let getWhere: Record<string, unknown> | undefined;
    const prisma = {
      activity: {
        count: async (args: { where: Record<string, unknown> }) => { listWhere = args.where; return 0; },
        findMany: async (args: { where: Record<string, unknown> }) => { listWhere = args.where; return []; },
        findFirst: async (args: { where: Record<string, unknown> }) => { getWhere = args.where; return activity(); },
      },
    };
    const controller = new ActivitiesController(prisma as never);

    await controller.list(request("sales_rep"));
    await controller.get(request("sales_rep"), recordId);

    assert.equal(listWhere?.assignedToUserId, userId);
    assert.equal(getWhere?.organizationId, organizationId);
    assert.equal(getWhere?.assignedToUserId, userId);
  });

  it("rejects a representative filter that attempts to select another assignee", async () => {
    const controller = new ActivitiesController({ activity: { findFirst: async () => activity() } } as never);
    await assert.rejects(
      controller.list(request("sales_rep"), undefined, undefined, undefined, undefined, otherUserId),
      ForbiddenException,
    );
  });

  it("creates activities with server-controlled tenant, creator, and default assignee", async () => {
    let args: Record<string, unknown> | undefined;
    let notificationData: Record<string, unknown> | undefined;
    const prisma = {
      membership: { findFirst: async () => ({ userId }) },
      $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
      notification: { create: async (value: { data: Record<string, unknown> }) => { notificationData = value.data; return value.data; } },
      activity: {
        create: async (value: Record<string, unknown>) => {
          args = value;
          return activity({ type: "CALL", title: "Call customer" });
        },
      },
    };
    const controller = new ActivitiesController(prisma as never);
    const result = await controller.create(request(), {
      type: "call",
      title: " Call customer ",
      organizationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      createdByUserId: otherUserId,
      assignedToUserId: otherUserId,
    });

    const data = args?.data as Record<string, unknown>;
    assert.equal(data.organizationId, organizationId);
    assert.equal(data.createdByUserId, userId);
    assert.equal(data.assignedToUserId, otherUserId);
    assert.equal(data.title, "Call customer");
    assert.equal(notificationData?.organizationId, organizationId);
    assert.equal(notificationData?.recipientUserId, otherUserId);
    assert.equal(notificationData?.activityId, recordId);
    assert.equal(result.data.type, "call");
  });

  it("requires related record type and ID together", async () => {
    const controller = new ActivitiesController({ activity: {} } as never);
    await assert.rejects(
      controller.create(request(), { type: "task", title: "Follow up", relatedToType: "lead" }),
      BadRequestException,
    );
  });

  it("rejects a related record outside the active organization", async () => {
    const prisma = {
      membership: { findFirst: async () => ({ userId }) },
      lead: { findFirst: async () => null },
      activity: {},
    };
    const controller = new ActivitiesController(prisma as never);
    await assert.rejects(
      controller.create(request(), {
        type: "call",
        title: "Follow up",
        relatedToType: "lead",
        relatedToId: recordId,
      }),
      BadRequestException,
    );
  });

  it("sets and clears completedAt as status changes", async () => {
    let patch: Record<string, unknown> | undefined;
    let calls = 0;
    const prisma = {
      $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
      activityHistory: { createMany: async () => ({ count: 1 }) },
      activity: {
        findFirst: async () => {
          calls += 1;
          return calls === 1 ? activity({ completedAt: null, status: "OPEN" }) : activity({
            status: "COMPLETED",
            completedAt: patch?.completedAt,
          });
        },
        updateMany: async (args: { data: Record<string, unknown> }) => {
          patch = args.data;
          return { count: 1 };
        },
      },
    };
    const controller = new ActivitiesController(prisma as never);
    await controller.update(request(), recordId, { status: "completed" });

    assert.equal(patch?.status, "COMPLETED");
    assert.ok(patch?.completedAt instanceof Date);
  });

  it("notifies the creator when another member completes an activity", async () => {
    let notification: Record<string, unknown> | undefined;
    let lookups = 0;
    const prisma = {
      $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
      notification: { create: async (args: { data: Record<string, unknown> }) => { notification = args.data; return args.data; } },
      activityHistory: { createMany: async () => ({ count: 1 }) },
      activity: {
        findFirst: async () => activity({
          createdByUserId: otherUserId,
          status: lookups++ === 0 ? "OPEN" : "COMPLETED",
          completedAt: lookups > 1 ? new Date("2026-10-31T10:00:00.000Z") : null,
        }),
        updateMany: async () => ({ count: 1 }),
      },
    };
    const controller = new ActivitiesController(prisma as never);

    await controller.update(request("admin"), recordId, { status: "completed" });

    assert.equal(notification?.organizationId, organizationId);
    assert.equal(notification?.recipientUserId, otherUserId);
    assert.equal(notification?.activityId, recordId);
    assert.equal(notification?.type, "ACTIVITY_COMPLETED");
    assert.equal(notification?.body, "Follow up");
  });

  it("prevents representatives from changing activity assignments", async () => {
    const controller = new ActivitiesController({ activity: { findFirst: async () => activity() } } as never);
    await assert.rejects(
      controller.update(request("sales_rep"), recordId, { assignedToUserId: otherUserId }),
      ForbiddenException,
    );
  });

  it("requires task assignment permission when reassigning a field-work meeting", async () => {
    const controller = new ActivitiesController({
      activity: { findFirst: async () => activity({ type: "MEETING", category: "DEMO" }) },
    } as never);
    await assert.rejects(
      controller.update(
        request("sales_rep", ["tasks"], ["field_work.update", "activities.assign"]),
        recordId,
        { assignedToUserId: otherUserId },
      ),
      ForbiddenException,
    );
  });

  it("archives activities only inside the verified organization", async () => {
    let args: { where: Record<string, unknown>; data: Record<string, unknown> } | undefined;
    const prisma = {
      activity: {
        findFirst: async () => activity(),
        updateMany: async (value: typeof args) => {
          args = value;
          return { count: 1 };
        },
      },
    };
    const controller = new ActivitiesController(prisma as never);

    assert.deepEqual(await controller.archive(request(), recordId), { ok: true });
    assert.equal(args?.where.id, recordId);
    assert.equal(args?.where.organizationId, organizationId);
    assert.equal(args?.where.archivedAt, null);
    assert.ok(args?.data.archivedAt instanceof Date);
  });

  it("bulk updates only selected active activities in the verified organization", async () => {
    let selection: Record<string, unknown> | undefined;
    let update: { where: Record<string, unknown>; data: Record<string, unknown> } | undefined;
    const controller = new ActivitiesController({ $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation({
      activity: {
        findMany: async (args: { where: Record<string, unknown> }) => { selection = args.where; return [{ id: recordId, title: "Follow up", assignedToUserId: userId }]; },
        updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => { update = args; return { count: 1 }; },
      },
    }) } as never);

    const result = await controller.bulkUpdate(request(), { ids: [recordId], status: "completed" });

    assert.equal(selection?.organizationId, organizationId);
    assert.equal(selection?.archivedAt, null);
    assert.deepEqual(selection?.id, { in: [recordId] });
    assert.equal(update?.where.organizationId, organizationId);
    assert.equal(update?.data.status, "COMPLETED");
    assert.ok(update?.data.completedAt instanceof Date);
    assert.deepEqual(result, { data: { updatedCount: 1 } });
  });

  it("does not partially bulk archive if any selected activity is unavailable", async () => {
    let updateCalled = false;
    const controller = new ActivitiesController({ $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation({
      activity: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => {
          assert.equal(where.organizationId, organizationId);
          return [];
        },
        updateMany: async () => { updateCalled = true; return { count: 0 }; },
      },
    }) } as never);

    await assert.rejects(controller.bulkArchive(request(), { ids: [recordId] }), NotFoundException);
    assert.equal(updateCalled, false);
  });

  it("returns not found for an activity outside the verified organization", async () => {
    const controller = new ActivitiesController({
      activity: { findFirst: async () => null, updateMany: async () => ({ count: 0 }) },
    } as never);
    await assert.rejects(controller.archive(request(), recordId), NotFoundException);
  });

});
