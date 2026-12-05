import { Prisma } from "../../generated/prisma/client.js";

type TaskStageClient = Pick<Prisma.TransactionClient, "taskStage">;

const defaultStages = [
  { name: "To do", status: "OPEN" as const, position: 0, color: "#64748b" },
  { name: "In progress", status: "IN_PROGRESS" as const, position: 1, color: "#3b82f6" },
  { name: "Review", status: "IN_PROGRESS" as const, position: 2, color: "#f59e0b" },
  { name: "Done", status: "COMPLETED" as const, position: 3, color: "#22c55e" },
  { name: "Cancelled", status: "CANCELLED" as const, position: 4, color: "#94a3b8" },
];

export async function ensureTaskStages(client: TaskStageClient, organizationId: string) {
  let stages = await client.taskStage.findMany({ where: { organizationId, archivedAt: null }, orderBy: { position: "asc" } });
  if (!stages.length) {
    await client.taskStage.createMany({ data: defaultStages.map((stage) => ({ ...stage, organizationId })), skipDuplicates: true });
    stages = await client.taskStage.findMany({ where: { organizationId, archivedAt: null }, orderBy: { position: "asc" } });
  }
  return stages;
}
