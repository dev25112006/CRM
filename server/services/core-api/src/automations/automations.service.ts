import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { ensureTaskStages } from "../tasks/task-stages.js";

type LeadEvent = {
  organizationId: string;
  actorUserId: string;
  leadId: string;
  leadName: string;
  leadOwnerUserId: string;
  status: string;
  event: "lead_created" | "lead_status_changed";
};

@Injectable()
export class AutomationsService {
  async runForLead(tx: Prisma.TransactionClient, event: LeadEvent) {
    const generatedTaskIds: string[] = [];
    const trigger = event.event === "lead_created" ? "LEAD_CREATED" : "LEAD_STATUS_CHANGED";
    const rules = await tx.automationRule.findMany({
      where: { organizationId: event.organizationId, trigger, enabled: true, archivedAt: null },
    });
    const matchingRules = rules.filter((rule) =>
      rule.trigger !== "LEAD_STATUS_CHANGED" || rule.triggerStatus?.toLowerCase() === event.status.toLowerCase(),
    );
    if (matchingRules.length === 0) return generatedTaskIds;

    const previousRuns = await tx.automationRun.findMany({
      where: {
        organizationId: event.organizationId,
        leadId: event.leadId,
        ruleId: { in: matchingRules.map(({ id }) => id) },
      },
      select: { ruleId: true },
    });
    const completedRuleIds = new Set(previousRuns.map(({ ruleId }) => ruleId));

    for (const rule of matchingRules) {
      if (completedRuleIds.has(rule.id)) continue;

      const dueAt = new Date();
      dueAt.setUTCDate(dueAt.getUTCDate() + rule.dueInDays);
      const stage = (await ensureTaskStages(tx, event.organizationId)).find(({ status }) => status === "OPEN");
      if (!stage) throw new Error(`No active To do task stage exists for organization ${event.organizationId}`);
      const title = rule.activityTitle.replaceAll("{{leadName}}", event.leadName).slice(0, 160);
      const task = await tx.task.create({
        data: {
          organizationId: event.organizationId,
          stageId: stage.id,
          title,
          status: "OPEN",
          priority: rule.activityPriority,
          dueAt,
          assignedToUserId: event.leadOwnerUserId,
          relatedToType: "LEAD",
          relatedToId: event.leadId,
          createdByUserId: event.actorUserId,
        },
        select: { id: true },
      });
      generatedTaskIds.push(task.id);
      await tx.taskHistory.create({
        data: { organizationId: event.organizationId, taskId: task.id, actorUserId: event.actorUserId, action: "created", toValue: "open" },
      });

      if (event.leadOwnerUserId !== event.actorUserId) {
        await tx.notification.create({
          data: {
            organizationId: event.organizationId,
            recipientUserId: event.leadOwnerUserId,
            taskId: task.id,
            type: "ACTIVITY_ASSIGNED",
            title: "Task assigned to you",
            body: title,
          },
        });
      }

      await tx.automationRun.create({
        data: {
          organizationId: event.organizationId,
          ruleId: rule.id,
          leadId: event.leadId,
          taskId: task.id,
        },
      });
    }
    return generatedTaskIds;
  }
}
