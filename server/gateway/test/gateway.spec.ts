import assert from "node:assert/strict";
import { request as httpRequest, createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createGateway } from "../src/gateway.js";

type Seen = { method?: string; url?: string; headers: IncomingMessage["headers"]; body: string };

function listen(server: Server) {
  return new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}
const close = (server: Server) => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });

function fakeUpstream(name: string, seen: Seen[]) {
  return createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
      if (request.url === "/health" || request.url?.endsWith("/health") || request.url === "/health/ready") {
        response.writeHead(200).end("ok");
        return;
      }
      if (request.url === "/api/v1/slow") return; // never answers
      response.writeHead(201, { "Content-Type": "application/json", "Set-Cookie": ["a=1; HttpOnly", "b=2; HttpOnly"], "X-Upstream": name });
      response.end(JSON.stringify({ upstream: name, body: Buffer.concat(chunks).toString() }));
    });
  });
}

function send(port: number, path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; headers: IncomingMessage["headers"]; body: string }>((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    });
    request.on("error", reject);
    request.end(options.body);
  });
}

describe("gateway", () => {
  const coreSeen: Seen[] = [];
  const notificationSeen: Seen[] = [];
  const core = fakeUpstream("core-api", coreSeen);
  const notifications = fakeUpstream("notification-service", notificationSeen);
  let gateway: Server;
  let gatewayPort: number;
  let deadGateway: Server;
  let deadPort: number;

  before(async () => {
    const corePort = await listen(core);
    const notificationPort = await listen(notifications);
    const upstreams = {
      core: { name: "core-api", origin: `http://127.0.0.1:${corePort}`, healthPath: "/api/v1/health" },
      notifications: { name: "notification-service", origin: `http://127.0.0.1:${notificationPort}`, healthPath: "/health/ready" },
    };
    gateway = createGateway({ routes: [{ prefix: "/api/v1/notifications", upstream: upstreams.notifications }], defaultUpstream: upstreams.core, upstreamTimeoutMs: 300 });
    gatewayPort = await listen(gateway);
    deadGateway = createGateway({
      routes: [],
      defaultUpstream: { name: "core-api", origin: "http://127.0.0.1:9", healthPath: "/api/v1/health" },
      upstreamTimeoutMs: 300,
    });
    deadPort = await listen(deadGateway);
  });
  after(async () => { await Promise.all([close(gateway), close(deadGateway), close(core), close(notifications)]); });

  it("routes notification endpoints to the notification service and everything else to the core API", async () => {
    const n = await send(gatewayPort, "/api/v1/notifications?limit=20");
    assert.equal(JSON.parse(n.body).upstream, "notification-service");
    assert.equal(notificationSeen.at(-1)?.url, "/api/v1/notifications?limit=20");
    const c = await send(gatewayPort, "/api/v1/leads?limit=1");
    assert.equal(JSON.parse(c.body).upstream, "core-api");
    assert.equal(coreSeen.at(-1)?.url, "/api/v1/leads?limit=1");
    const internal = await send(gatewayPort, "/internal/v1/tenants/provision", { method: "POST", body: "{}" });
    assert.equal(JSON.parse(internal.body).upstream, "core-api");
    // A path that merely starts with the prefix must not be captured.
    assert.equal(JSON.parse((await send(gatewayPort, "/api/v1/notifications-export")).body).upstream, "core-api");
  });

  it("preserves status, multiple Set-Cookie headers, bodies and caller headers", async () => {
    const response = await send(gatewayPort, "/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "myr_session=s", origin: "http://localhost:3000", "x-organization-id": "org-a" },
      body: JSON.stringify({ email: "a@example.com" }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(response.headers["set-cookie"], ["a=1; HttpOnly", "b=2; HttpOnly"]);
    assert.equal(JSON.parse(response.body).body, JSON.stringify({ email: "a@example.com" }));
    const seen = coreSeen.at(-1)!;
    assert.equal(seen.method, "POST");
    assert.equal(seen.headers.cookie, "myr_session=s");
    assert.equal(seen.headers.origin, "http://localhost:3000");
    assert.equal(seen.headers["x-organization-id"], "org-a");
  });

  it("adds a correlation id, appends the client address to X-Forwarded-For and drops hop-by-hop headers", async () => {
    const response = await send(gatewayPort, "/api/v1/leads", { headers: { "x-forwarded-for": "203.0.113.9", "x-request-id": "bad id", "keep-alive": "timeout=5" } });
    const seen = coreSeen.at(-1)!;
    assert.match(String(seen.headers["x-request-id"]), /^[0-9a-f-]{36}$/);
    assert.equal(response.headers["x-request-id"], seen.headers["x-request-id"]);
    assert.equal(seen.headers["x-forwarded-for"], "203.0.113.9, 127.0.0.1");
    assert.equal(seen.headers["keep-alive"], undefined);
    const kept = await send(gatewayPort, "/api/v1/leads", { headers: { "x-request-id": "req-12345678" } });
    assert.equal(kept.headers["x-request-id"], "req-12345678");
  });

  it("refuses absolute-form and protocol-relative targets", async () => {
    const before = coreSeen.length;
    const response = await send(gatewayPort, "//evil.example/api/v1/leads");
    assert.equal(response.status, 400);
    assert.equal(coreSeen.length, before);
  });

  it("returns structured 502 and 504 errors", async () => {
    const down = await send(deadPort, "/api/v1/leads");
    assert.equal(down.status, 502);
    assert.equal(JSON.parse(down.body).error.code, "bad_gateway");
    const slow = await send(gatewayPort, "/api/v1/slow");
    assert.equal(slow.status, 504);
    assert.equal(JSON.parse(slow.body).error.code, "gateway_timeout");
  });

  it("reports liveness and per-service readiness", async () => {
    assert.equal((await send(gatewayPort, "/health")).status, 200);
    const ready = await send(gatewayPort, "/health/ready");
    assert.equal(ready.status, 200);
    assert.deepEqual(JSON.parse(ready.body).upstreams, { "core-api": "up", "notification-service": "up" });
    const degraded = await send(deadPort, "/health/ready");
    assert.equal(degraded.status, 503);
    assert.deepEqual(JSON.parse(degraded.body).upstreams, { "core-api": "down" });
  });
});
