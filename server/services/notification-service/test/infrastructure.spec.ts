import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ServiceError } from "../src/domain/notification.js";
import { CoreApiTenantContextResolver } from "../src/infrastructure/core-api-tenant-context.js";
import { PgNotificationRepository } from "../src/infrastructure/pg-notification-repository.js";
import { resolvePostgresConnection } from "../src/infrastructure/postgres-url.js";

const credentials = { method: "GET", sessionCookie: "token", organizationId: "org-a", origin: undefined, requestId: "req-12345678" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("CoreApiTenantContextResolver", () => {
  it("forwards only the session cookie, tenant and origin, and verifies unsafe methods with POST", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const resolver = new CoreApiTenantContextResolver("http://core/api/v1", 1000, (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return json(200, { data: { userId: "user-a", organizationId: "org-a", role: "sales_rep" } });
    }) as never);

    assert.deepEqual(await resolver.resolve(credentials), { userId: "user-a", organizationId: "org-a" });
    await resolver.resolve({ ...credentials, method: "PATCH", origin: "http://localhost:3000" });

    assert.equal(requests[0]?.url, "http://core/api/v1/tenant-context");
    assert.equal(requests[0]?.init.method, "GET");
    assert.deepEqual(requests[0]?.init.headers, { accept: "application/json", "x-request-id": "req-12345678", cookie: "myr_session=token", "x-organization-id": "org-a" });
    assert.equal(requests[1]?.init.method, "POST");
    assert.equal((requests[1]?.init.headers as Record<string, string>).origin, "http://localhost:3000");
  });

  it("relays the core API's authorization decision", async () => {
    const resolver = new CoreApiTenantContextResolver("http://core/api/v1", 1000, (async () =>
      json(403, { error: { code: "subscription_expired", message: "An active subscription is required to access this workspace.", details: null } })) as never);
    await assert.rejects(resolver.resolve(credentials), (error: unknown) =>
      error instanceof ServiceError && error.status === 403 && error.code === "subscription_expired");
  });

  it("fails closed with 503 when the core API is unreachable, after one retry", async () => {
    let attempts = 0;
    const resolver = new CoreApiTenantContextResolver("http://core/api/v1", 1000, (async () => { attempts += 1; throw new TypeError("fetch failed"); }) as never);
    await assert.rejects(resolver.resolve(credentials), (error: unknown) => error instanceof ServiceError && error.status === 503);
    assert.equal(attempts, 2);
  });

  it("fails closed on malformed or server-error responses", async () => {
    for (const response of [() => json(200, { data: {} }), () => json(500, { error: { code: "internal_error", message: "x" } }), () => new Response("<html>", { status: 400 })]) {
      const resolver = new CoreApiTenantContextResolver("http://core/api/v1", 1000, (async () => response()) as never);
      await assert.rejects(resolver.resolve(credentials), (error: unknown) => error instanceof ServiceError && error.status === 503);
    }
  });
});

describe("PgNotificationRepository", () => {
  it("scopes every query by organization and recipient", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes("count(*)")) return { rows: [{ unread: 3 }], rowCount: 1 };
        if (sql.startsWith("SELECT id")) return { rows: [{ id: "n1", type: "activity_assigned", title: "t", body: "b", activity_id: null, task_id: "task-1", resource_id: null, read_at: null, created_at: new Date("2026-10-30T12:00:00Z") }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    };
    const repository = new PgNotificationRepository(pool as never);
    const recipient = { organizationId: "org-a", userId: "user-a" };

    const page = await repository.listForRecipient(recipient, 10);
    assert.equal(page.unreadCount, 3);
    assert.equal(page.notifications[0]?.createdAt, "2026-10-30T12:00:00.000Z");
    assert.equal(page.notifications[0]?.taskId, "task-1");
    assert.equal(await repository.markRead(recipient, "n9"), false);
    assert.equal(await repository.markAllRead(recipient), 0);

    for (const query of queries) {
      assert.match(query.sql, /organization_id = \$\d/);
      assert.match(query.sql, /recipient_user_id = \$\d/);
    }
    assert.ok(queries.every((query) => query.params.includes("org-a") && query.params.includes("user-a")));
  });
});

describe("resolvePostgresConnection", () => {
  it("requires TLS in production and keeps libpq semantics for sslmode=require", () => {
    assert.throws(() => resolvePostgresConnection("postgresql://u:p@db/app", "production"), /TLS/);
    assert.match(resolvePostgresConnection("postgresql://u:p@db/app?sslmode=require", "production"), /uselibpqcompat=true/);
    assert.equal(resolvePostgresConnection("postgresql://u:p@db/app", "development"), "postgresql://u:p@db/app");
  });

  it("tolerates raw @ characters in passwords like the core API", () => {
    assert.equal(new URL(resolvePostgresConnection("postgresql://user:p@ss@db:5432/app", "development")).password, "p%40ss");
  });

  it("rejects URLs without a host or database", () => {
    assert.throws(() => resolvePostgresConnection("postgresql://db", "development"));
    assert.throws(() => resolvePostgresConnection("mysql://u:p@db/app", "development"));
  });
});
