import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { NotificationRepository, RequestCredentials, TenantContextResolver } from "../src/application/ports.js";
import { ServiceError, type Notification, type Recipient } from "../src/domain/notification.js";
import { createHttpServer } from "../src/presentation/http-server.js";

const userId = "11111111-1111-4111-8111-111111111111";
const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const notificationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const sample: Notification = {
  id: notificationId, type: "activity_assigned", title: "Activity assigned to you", body: "Follow up",
  activityId: notificationId, taskId: null, resourceId: null, readAt: null, createdAt: "2026-10-30T12:00:00.000Z",
};

class RecordingRepository implements NotificationRepository {
  calls: Array<{ op: string; recipient: Recipient; arg?: unknown }> = [];
  markReadResult = true;
  async listForRecipient(recipient: Recipient, limit: number) { this.calls.push({ op: "list", recipient, arg: limit }); return { notifications: [sample], unreadCount: 1 }; }
  async markRead(recipient: Recipient, id: string) { this.calls.push({ op: "read", recipient, arg: id }); return this.markReadResult; }
  async markAllRead(recipient: Recipient) { this.calls.push({ op: "read-all", recipient }); return 2; }
  async ping() {}
}

class FakeResolver implements TenantContextResolver {
  seen: RequestCredentials[] = [];
  failure: ServiceError | null = null;
  async resolve(credentials: RequestCredentials) {
    this.seen.push(credentials);
    if (this.failure) throw this.failure;
    return { organizationId, userId };
  }
}

describe("notification service HTTP API", () => {
  const repository = new RecordingRepository();
  const resolver = new FakeResolver();
  let server: Server;
  let base: string;

  before(async () => {
    server = createHttpServer({ repository, tenantContext: resolver });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));

  it("lists notifications for the verified recipient only and keeps the response contract", async () => {
    repository.calls = [];
    const response = await fetch(`${base}/api/v1/notifications?limit=5`, { headers: { cookie: "myr_session=abc; other=1", "x-organization-id": organizationId } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data: [sample], meta: { unreadCount: 1 } });
    assert.deepEqual(repository.calls, [{ op: "list", recipient: { organizationId, userId }, arg: 5 }]);
    assert.equal(resolver.seen.at(-1)?.sessionCookie, "abc");
    assert.equal(resolver.seen.at(-1)?.organizationId, organizationId);
    assert.ok(response.headers.get("x-request-id"));
    assert.equal(response.headers.get("cache-control"), "no-store");
  });

  it("defaults to 20 items and rejects invalid limits before touching the repository", async () => {
    repository.calls = [];
    await fetch(`${base}/api/v1/notifications`);
    assert.equal(repository.calls[0]?.arg, 20);
    repository.calls = [];
    for (const query of ["limit=0", "limit=51", "limit=abc", "limit=", "limit=1&limit=2"]) {
      const response = await fetch(`${base}/api/v1/notifications?${query}`);
      assert.equal(response.status, 400, query);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, "validation_error");
    }
    assert.equal(repository.calls.length, 0);
  });

  it("marks a notification read and returns 404 when it is not the recipient's", async () => {
    repository.calls = [];
    repository.markReadResult = true;
    const ok = await fetch(`${base}/api/v1/notifications/${notificationId}/read`, { method: "PATCH", headers: { origin: "http://localhost:3000" } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
    assert.deepEqual(repository.calls[0], { op: "read", recipient: { organizationId, userId }, arg: notificationId });
    assert.equal(resolver.seen.at(-1)?.method, "PATCH");
    assert.equal(resolver.seen.at(-1)?.origin, "http://localhost:3000");

    repository.markReadResult = false;
    const missing = await fetch(`${base}/api/v1/notifications/${notificationId}/read`, { method: "PATCH" });
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, "not_found");

    const invalid = await fetch(`${base}/api/v1/notifications/not-a-uuid/read`, { method: "PATCH" });
    assert.equal(invalid.status, 400);
    const malformed = await fetch(`${base}/api/v1/notifications/%E0%A4%A/read`, { method: "PATCH" });
    assert.equal(malformed.status, 400);
  });

  it("marks all of the current member's notifications read", async () => {
    repository.calls = [];
    const response = await fetch(`${base}/api/v1/notifications/read-all`, { method: "POST" });
    assert.deepEqual(await response.json(), { ok: true, updated: 2 });
    assert.deepEqual(repository.calls, [{ op: "read-all", recipient: { organizationId, userId } }]);
  });

  it("passes authentication and tenant failures through without touching data", async () => {
    repository.calls = [];
    resolver.failure = new ServiceError(404, "not_found", "Organization not found");
    const response = await fetch(`${base}/api/v1/notifications`, { headers: { "x-organization-id": "other-org" } });
    resolver.failure = null;
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: { code: "not_found", message: "Organization not found", details: null } });
    assert.equal(repository.calls.length, 0);
  });

  it("does not expose unknown routes or wrong methods and accepts only a safe request id", async () => {
    assert.equal((await fetch(`${base}/api/v1/notifications/read-all`)).status, 404);
    assert.equal((await fetch(`${base}/api/v1/other`)).status, 404);
    const response = await fetch(`${base}/health`, { headers: { "x-request-id": "bad id with spaces" } });
    assert.notEqual(response.headers.get("x-request-id"), "bad id with spaces");
    assert.equal((await fetch(`${base}/health/ready`)).status, 200);
    const kept = await fetch(`${base}/health`, { headers: { "x-request-id": "req-12345678" } });
    assert.equal(kept.headers.get("x-request-id"), "req-12345678");
  });
});
