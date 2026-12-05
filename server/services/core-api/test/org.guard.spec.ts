import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { OrgGuard } from "../src/auth/org.guard.js";

function makeContext(request: Record<string, unknown>) {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  };
}

describe("OrgGuard", () => {
  it("accepts only an active organization membership and sets the verified scope", async () => {
    const request = {
      headers: { "x-organization-id": "org-a" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => ({
      organizationId: "org-a",
      role: "SALES_REP",
      enabledModules: ["leads"],
      organization: { status: "ACTIVE", subscriptionStatus: "ACTIVE", subscriptionEndsAt: new Date(Date.now() + 60_000), enabledModules: ["leads"] },
    }) } };
    const guard = new OrgGuard(prisma as never);

    assert.equal(await guard.canActivate(makeContext(request) as never), true);
    assert.equal(request.orgId, "org-a");
    assert.equal(request.organizationRole, "sales_rep");
  });

  it("rejects an organization ID that the authenticated user is not a member of", async () => {
    const request = {
      headers: { "x-organization-id": "org-b" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => null } };
    const guard = new OrgGuard(prisma as never);

    await assert.rejects(guard.canActivate(makeContext(request) as never), NotFoundException);
    assert.equal(request.orgId, undefined);
  });

  it("isolates three separate CRM tenants when users select a workspace", async () => {
    const tenantByUser = new Map([
      ["crm-1-user", "crm-1"],
      ["crm-2-user", "crm-2"],
      ["crm-3-user", "crm-3"],
    ]);
    const guard = new OrgGuard({
      membership: {
        findFirst: async ({ where }: { where: { userId: string; organizationId: string } }) => {
          const tenant = tenantByUser.get(where.userId);
          if (tenant !== where.organizationId) return null;
          return {
            organizationId: tenant,
            role: "OWNER",
            enabledModules: null,
            organization: {
              status: "ACTIVE",
              subscriptionStatus: "ACTIVE",
              subscriptionEndsAt: new Date(Date.now() + 60_000),
              enabledModules: ["leads"],
            },
          };
        },
      },
    } as never);

    for (const [userId, ownTenant] of tenantByUser) {
      const ownRequest: Record<string, unknown> = { headers: { "x-organization-id": ownTenant }, params: {}, path: "/api/v1/leads", userId };
      assert.equal(await guard.canActivate(makeContext(ownRequest) as never), true);
      assert.equal(ownRequest.orgId, ownTenant);

      for (const otherTenant of tenantByUser.values()) {
        if (otherTenant === ownTenant) continue;
        const crossTenantRequest: Record<string, unknown> = { headers: { "x-organization-id": otherTenant }, params: {}, path: "/api/v1/leads", userId };
        await assert.rejects(guard.canActivate(makeContext(crossTenantRequest) as never), NotFoundException);
        assert.equal(crossTenantRequest.orgId, undefined);
      }
    }
  });

  it("blocks members of a suspended organization", async () => {
    const request = {
      headers: { "x-organization-id": "org-a" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => ({
      organizationId: "org-a",
      role: "OWNER",
      organization: { status: "SUSPENDED", subscriptionStatus: "ACTIVE", subscriptionEndsAt: new Date(Date.now() + 60_000) },
    }) } };
    const guard = new OrgGuard(prisma as never);

    await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
      error instanceof Error && error.message.includes("workspace has been suspended"),
    );
    assert.equal(request.orgId, undefined);
  });

  it("blocks workspace data when there is no active subscription", async () => {
    const request = {
      headers: { "x-organization-id": "org-a" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => ({
      organizationId: "org-a",
      role: "OWNER",
      organization: { status: "ACTIVE", subscriptionStatus: "PENDING", subscriptionEndsAt: null },
    }) } };
    const guard = new OrgGuard(prisma as never);

    await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
      error instanceof Error && error.message.includes("active subscription is required"),
    );
    assert.equal(request.orgId, undefined);
  });

  it("blocks expired subscriptions even if their stored status is still active", async () => {
    const request = {
      headers: { "x-organization-id": "org-a" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => ({
      organizationId: "org-a",
      role: "OWNER",
      organization: { status: "ACTIVE", subscriptionStatus: "ACTIVE", subscriptionEndsAt: new Date(Date.now() - 60_000) },
    }) } };
    const guard = new OrgGuard(prisma as never);

    await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
      typeof error === "object" && error !== null && "response" in error &&
      (error.response as { code?: string }).code === "subscription_expired",
    );
  });

  it("fails closed when an active subscription has no expiry date", async () => {
    const request = {
      headers: { "x-organization-id": "org-a" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => ({
      organizationId: "org-a",
      role: "OWNER",
      organization: { status: "ACTIVE", subscriptionStatus: "ACTIVE", subscriptionEndsAt: null },
    }) } };
    const guard = new OrgGuard(prisma as never);

    await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
      typeof error === "object" && error !== null && "response" in error &&
      (error.response as { code?: string }).code === "subscription_expired",
    );
  });

  it("blocks direct API access to a module disabled for the tenant", async () => {
    const request = {
      headers: { "x-organization-id": "org-a" },
      params: {},
      path: "/api/v1/leads",
      userId: "user-a",
    };
    const prisma = { membership: { findFirst: async () => ({
      organizationId: "org-a",
      role: "OWNER",
      organization: {
        status: "ACTIVE",
        subscriptionStatus: "ACTIVE",
        subscriptionEndsAt: new Date(Date.now() + 60_000),
        enabledModules: ["contacts"],
      },
    }) } };
    const guard = new OrgGuard(prisma as never);

    await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
      error instanceof ForbiddenException &&
      (error.getResponse() as { code?: string }).code === "module_disabled",
    );
  });

  it("uses the workspace module entitlement snapshot to block modules that are not enabled", async () => {
    const request = { headers: { "x-organization-id": "org-a" }, params: {}, path: "/api/v1/tasks", userId: "user-a" };
    const prisma = {
      membership: { findFirst: async () => ({
        organizationId: "org-a", role: "OWNER", enabledModules: null,
        organization: { status: "ACTIVE", subscriptionStatus: "ACTIVE", subscriptionEndsAt: new Date(Date.now() + 60_000), enabledModules: ["leads"] },
      }) },
    };
    const guard = new OrgGuard(prisma as never);
    await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
      error instanceof ForbiddenException && (error.getResponse() as { code?: string }).code === "module_disabled",
    );
  });

  it("allows Tasks without Activities when Tasks is independently enabled", async () => {
    const request = { headers: { "x-organization-id": "org-a" }, params: {}, path: "/api/v1/tasks", userId: "user-a" };
    const guard = new OrgGuard({
      membership: { findFirst: async () => ({
        organizationId: "org-a",
        role: "OWNER",
        enabledModules: null,
        organization: {
          status: "ACTIVE",
          subscriptionStatus: "ACTIVE",
          subscriptionEndsAt: new Date(Date.now() + 60_000),
          enabledModules: ["tasks"],
        },
      }) },
    } as never);

    assert.equal(await guard.canActivate(makeContext(request) as never), true);
    assert.deepEqual(request.enabledModules, ["tasks", "subscription"]);
  });

  it("leaves shared activity endpoints to enforce the record-specific Tasks or Activities module", async () => {
    const request = { headers: { "x-organization-id": "org-a" }, params: {}, path: "/api/v1/activities", userId: "user-a" };
    const guard = new OrgGuard({
      membership: { findFirst: async () => ({
        organizationId: "org-a",
        role: "OWNER",
        enabledModules: null,
        organization: {
          status: "ACTIVE",
          subscriptionStatus: "ACTIVE",
          subscriptionEndsAt: new Date(Date.now() + 60_000),
          enabledModules: ["tasks"],
        },
      }) },
    } as never);

    assert.equal(await guard.canActivate(makeContext(request) as never), true);
    assert.deepEqual(request.enabledModules, ["tasks", "subscription"]);
  });

  it("restricts employee API access to their assigned workspace modules and always hides Team", async () => {
    const makeGuard = (path: string) => {
      const request = {
        headers: { "x-organization-id": "org-a" },
        params: {},
        path,
        userId: "user-a",
      };
      const guard = new OrgGuard({
        membership: { findFirst: async () => ({
          organizationId: "org-a",
          role: "SALES_REP",
          enabledModules: ["contacts"],
          organization: {
            status: "ACTIVE",
            subscriptionStatus: "ACTIVE",
            subscriptionEndsAt: new Date(Date.now() + 60_000),
            enabledModules: ["leads", "contacts", "team", "settings"],
          },
        }) },
      } as never);
      return { guard, request };
    };

    const contacts = makeGuard("/api/v1/contacts");
    assert.equal(await contacts.guard.canActivate(makeContext(contacts.request) as never), true);
    assert.deepEqual(contacts.request.enabledModules, ["contacts"]);

    for (const path of ["/api/v1/leads", "/api/v1/organizations/members"]) {
      const { guard, request } = makeGuard(path);
      await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
        error instanceof ForbiddenException &&
        (error.getResponse() as { code?: string }).code === "module_disabled",
      );
    }
  });

  it("enforces email, audit-log, and settings module access on their API routes", async () => {
    for (const [path, enabledModules] of [
      ["/api/v1/emails", ["leads"]],
      ["/api/v1/automations", ["leads"]],
      ["/api/v1/reports/summary", ["leads"]],
      ["/api/v1/audit-logs", ["leads"]],
      ["/api/v1/settings", ["leads"]],
    ] as const) {
      const request = {
        headers: { "x-organization-id": "org-a" },
        params: {},
        path,
        userId: "user-a",
      };
      const guard = new OrgGuard({
        membership: { findFirst: async () => ({
          organizationId: "org-a",
          role: "OWNER",
          organization: {
            status: "ACTIVE",
            subscriptionStatus: "ACTIVE",
            subscriptionEndsAt: new Date(Date.now() + 60_000),
            enabledModules,
          },
        }) },
      } as never);

      await assert.rejects(guard.canActivate(makeContext(request) as never), (error: unknown) =>
        error instanceof ForbiddenException &&
        (error.getResponse() as { code?: string }).code === "module_disabled",
      );
    }
  });
});
