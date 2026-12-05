import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { TasksController } from "../src/tasks/tasks.controller.js";
import type { HttpRequest } from "../src/common/http.types.js";

const userId = "11111111-1111-4111-8111-111111111111";
const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const taskId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const prerequisiteId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const stageId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const request: HttpRequest = {
  userId,
  orgId: organizationId,
  organizationRole: "owner",
  enabledModules: ["tasks"],
  headers: {},
  params: {},
  path: "/api/v1/tasks",
};

const taskRecord = {
  id: taskId,
  organizationId,
  projectId: null,
  parentTaskId: null,
  recurrenceParentId: null,
  recurrenceFrequency: "WEEKLY",
  recurrenceInterval: 1,
  recurrenceEndAt: null,
  category: null,
  title: "Prepare proposal",
  description: null,
  status: "OPEN",
  priority: "NORMAL",
  dueAt: null,
  completedAt: null,
  assignedToUserId: userId,
  relatedToType: null,
  relatedToId: null,
  createdByUserId: userId,
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-12-01T10:00:00.000Z"),
  stage: { id: stageId, name: "To do", status: "OPEN", position: 0, color: "#64748b" },
  project: null,
  assignee: { user: { id: userId, name: "Alex Morgan" } },
  creator: { user: { id: userId, name: "Alex Morgan" } },
  checklistItems: [],
  dependencies: [],
  subtasks: [],
};

describe("TasksController", () => {
  it("creates a first-class task with its checklist and recurrence settings", async () => {
    let taskCreateArgs: Record<string, unknown> | undefined;
    const tx = {
      task: { create: async (args: Record<string, unknown>) => { taskCreateArgs = args; return taskRecord; } },
      taskHistory: { create: async () => ({}) },
    };
    const prisma = {
      taskStage: { findMany: async () => [taskRecord.stage] },
      membership: { findFirst: async () => ({ userId }) },
      $transaction: async (operation: (value: unknown) => Promise<unknown>) => operation(tx),
      activity: { create: async () => { throw new Error("Tasks must not be stored as activities"); } },
    };

    const response = await new TasksController(prisma as never).create(request, {
      title: "Prepare proposal",
      recurrenceFrequency: "weekly",
      checklistItems: ["Confirm requirements"],
    });

    const data = taskCreateArgs?.data as Record<string, unknown>;
    assert.equal(data.organizationId, organizationId);
    assert.equal(data.stageId, stageId);
    assert.equal(data.createdByUserId, userId);
    assert.equal(data.recurrenceFrequency, "WEEKLY");
    assert.deepEqual(data.checklistItems, { create: [{ organizationId, title: "Confirm requirements", position: 0 }] });
    assert.equal(response.data.status, "open");
    assert.equal(response.data.checklistItems.length, 0);
  });

  it("rejects a dependency that would create a cycle", async () => {
    let createCalled = false;
    const prisma = {
      task: {
        findFirst: async ({ where }: { where: { id: string } }) =>
          where.id === taskId ? taskRecord : { id: prerequisiteId },
      },
      taskDependency: {
        findMany: async ({ where }: { where: { taskId: { in: string[] } } }) =>
          where.taskId.in.includes(prerequisiteId) ? [{ dependsOnTaskId: taskId }] : [],
        create: async () => { createCalled = true; return {}; },
      },
    };
    const controller = new TasksController(prisma as never);

    await assert.rejects(
      controller.addDependency(request, taskId, { dependsOnTaskId: prerequisiteId }),
      BadRequestException,
    );
    assert.equal(createCalled, false);
  });
});
