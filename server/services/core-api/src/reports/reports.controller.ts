import { Controller, Get, Inject, Req, UnauthorizedException } from "@nestjs/common";
import { HttpRequest } from "../common/http.types.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { DemoDataService } from "../demo-data/demo-data.controller.js";

@Controller("reports")
export class ReportsController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DemoDataService) private readonly demoData: DemoDataService,
  ) {}

  @Get("summary")
  async summary(@Req() request: HttpRequest) {
    if (!request.orgId || !request.userId) {
      throw new UnauthorizedException({ code: "unauthorized", message: "Authenticated organization context required" });
    }

    const organizationId = request.orgId;
    const userId = request.userId;
    await this.demoData.ensureWorkspaceSamples(organizationId, userId);
    const memberScope = request.organizationRole === "sales_rep" ? userId : null;
    const enabled = new Set(request.enabledModules ?? []);
    const featureByReport: Record<string, string> = {
      leads: "leads", deals: "deals", activities: "activities", contacts: "contacts", companies: "companies",
      vendors: "vendors", automation: "automation", email: "email", "billing-invoicing": "billing-invoicing",
      team: "team", pipelines: "deals", "audit-logs": "audit-logs",
    };
    const isSalesRep = request.organizationRole === "sales_rep";
    const [leadGroups, dealGroups, activityGroups, contactGroups, companyGroups, vendorGroups, automationGroups, emailGroups, invoiceGroups, teamGroups, pipelineGroups, auditGroups] = await Promise.all([
      enabled.has("leads") ? this.prisma.lead.groupBy({ by: ["status"], where: { organizationId, archivedAt: null, ...(isSalesRep ? { ownerUserId: userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("deals") ? this.prisma.deal.groupBy({ by: ["status"], where: { organizationId, archivedAt: null, ...(isSalesRep ? { ownerUserId: userId } : {}) }, _count: { _all: true }, _sum: { value: true } }) : Promise.resolve([]),
      enabled.has("activities") ? this.prisma.activity.groupBy({ by: ["status"], where: { organizationId, archivedAt: null, ...(isSalesRep ? { assignedToUserId: userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("contacts") ? this.prisma.contact.groupBy({ by: ["ownerUserId"], where: { organizationId, archivedAt: null, ...(isSalesRep ? { ownerUserId: userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("companies") ? this.prisma.company.groupBy({ by: ["status"], where: { organizationId, archivedAt: null, ...(isSalesRep ? { ownerUserId: userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("vendors") ? this.prisma.vendor.groupBy({ by: ["status"], where: { organizationId, archivedAt: null, ...(isSalesRep ? { ownerUserId: userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("automation") ? this.prisma.automationRule.groupBy({ by: ["enabled"], where: { organizationId, archivedAt: null }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("email") ? this.prisma.emailMessage.groupBy({ by: ["deliveryStatus"], where: { organizationId }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("billing-invoicing") ? this.prisma.billingInvoice.groupBy({ by: ["status"], where: { organizationId, ...(isSalesRep ? { ownerUserId: userId } : {}) }, _count: { _all: true }, _sum: { grandTotal: true } }) : Promise.resolve([]),
      enabled.has("team") ? this.prisma.membership.groupBy({ by: ["role"], where: { organizationId, status: "ACTIVE", ...(isSalesRep ? { userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("deals") ? this.prisma.pipeline.groupBy({ by: ["isDefault"], where: { organizationId }, _count: { _all: true } }) : Promise.resolve([]),
      enabled.has("audit-logs") ? this.prisma.auditLog.groupBy({ by: ["action"], where: { organizationId, ...(isSalesRep ? { actorUserId: userId } : {}) }, _count: { _all: true } }) : Promise.resolve([]),
    ]);
    const shape = (items: Array<{ status?: string; _count: { _all: number }; _sum?: { value?: { toString(): string } | null; grandTotal?: { toString(): string } | null } }>) => items.map((item) => ({ status: item.status?.toLowerCase() ?? "", count: item._count._all }));
    const leads = enabled.has("leads") ? shape(leadGroups) : [];
    const deals = enabled.has("deals") ? dealGroups.map((item) => ({ status: item.status.toLowerCase(), count: item._count._all, value: item._sum.value?.toString() ?? "0" })) : [];
    const activities = enabled.has("activities") ? shape(activityGroups) : [];
    const rowsFor = (module: string, rows: Array<{ status: string; count: number; value?: string }>) => enabled.has(featureByReport[module] ?? module) ? rows : [];
    const valueFor = (status: string) => Number(deals.find((group) => group.status === status)?.value ?? 0);

    return {
      data: {
        generatedAt: new Date().toISOString(),
        enabledModules: [...enabled],
        metrics: {
          totalLeads: leads.reduce((total, group) => total + group.count, 0),
          openDeals: deals.find((group) => group.status === "open")?.count ?? 0,
          openPipelineValue: valueFor("open").toFixed(2),
          wonRevenue: valueFor("won").toFixed(2),
          openActivities: activities
            .filter((group) => group.status === "open" || group.status === "in_progress")
            .reduce((total, group) => total + group.count, 0),
          completedActivities: activities.find((group) => group.status === "completed")?.count ?? 0,
        },
        leadsByStatus: leads,
        dealsByStatus: deals,
        activitiesByStatus: activities,
        moduleReports: {
          contactsByOwner: rowsFor("contacts", contactGroups.map((item) => ({ status: item.ownerUserId, count: item._count._all }))),
          companiesByStatus: rowsFor("companies", shape(companyGroups)),
          vendorsByStatus: rowsFor("vendors", shape(vendorGroups)),
          automationsByStatus: rowsFor("automation", automationGroups.map((item) => ({ status: item.enabled ? "enabled" : "paused", count: item._count._all }))),
          emailsByStatus: rowsFor("email", emailGroups.map((item) => ({ status: item.deliveryStatus.toLowerCase(), count: item._count._all }))),
          invoicesByStatus: rowsFor("billing-invoicing", invoiceGroups.map((item) => ({ status: item.status.toLowerCase(), count: item._count._all, value: item._sum.grandTotal?.toString() ?? "0" }))),
          teamByRole: rowsFor("team", teamGroups.map((item) => ({ status: item.role.toLowerCase(), count: item._count._all }))),
          pipelinesByType: rowsFor("pipelines", pipelineGroups.map((item) => ({ status: item.isDefault ? "default" : "custom", count: item._count._all }))),
          auditByAction: rowsFor("audit-logs", auditGroups.map((item) => ({ status: item.action.toLowerCase(), count: item._count._all }))),
        },
      },
    };
  }
}
