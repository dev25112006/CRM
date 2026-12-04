import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { NotificationRepository, TenantContextResolver } from "../application/ports.js";
import { ListNotifications, MarkAllNotificationsRead, MarkNotificationRead } from "../application/use-cases/notifications.js";
import { ServiceError } from "../domain/notification.js";

export type Logger = (entry: Record<string, unknown>) => void;

export type HttpDependencies = {
  repository: NotificationRepository;
  tenantContext: TenantContextResolver;
  log?: Logger;
};

const API_PREFIX = "/api/v1";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,100}$/;

function header(request: IncomingMessage, name: string) {
  const value = request.headers[name];
  return typeof value === "string" ? value : undefined;
}

function sessionCookie(request: IncomingMessage) {
  const cookie = header(request, "cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith("myr_session="));
  return cookie?.slice("myr_session=".length);
}

function send(response: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Permitted-Cross-Domain-Policies": "none",
    "Cache-Control": "no-store",
    ...(process.env.NODE_ENV === "production" ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
  });
  response.end(payload);
}

export function createHttpServer({ repository, tenantContext, log = () => {} }: HttpDependencies): Server {
  const listNotifications = new ListNotifications(repository);
  const markRead = new MarkNotificationRead(repository);
  const markAllRead = new MarkAllNotificationsRead(repository);

  async function route(request: IncomingMessage, response: ServerResponse, requestId: string) {
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", "http://notification-service");
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (method === "GET" && path === "/health") {
      return send(response, 200, { status: "ok", service: "notification-service" });
    }
    if (method === "GET" && path === "/health/ready") {
      try {
        await repository.ping();
        return send(response, 200, { status: "ready" });
      } catch {
        return send(response, 503, { status: "unavailable" });
      }
    }

    const readMatch = /^\/api\/v1\/notifications\/([^/]+)\/read$/.exec(path);
    const operation =
      method === "GET" && path === `${API_PREFIX}/notifications` ? "list"
      : method === "PATCH" && readMatch ? "read"
      : method === "POST" && path === `${API_PREFIX}/notifications/read-all` ? "read-all"
      : null;
    if (!operation) throw new ServiceError(404, "not_found", `Cannot ${method} ${path}`);

    const recipient = await tenantContext.resolve({
      method,
      sessionCookie: sessionCookie(request),
      organizationId: header(request, "x-organization-id"),
      origin: header(request, "origin"),
      requestId,
    });

    if (operation === "list") {
      const limits = url.searchParams.getAll("limit");
      if (limits.length > 1) throw new ServiceError(400, "validation_error", "limit must be between 1 and 50");
      return send(response, 200, await listNotifications.execute(recipient, limits[0]));
    }
    if (operation === "read") return send(response, 200, await markRead.execute(recipient, decodeURIComponent(readMatch![1]!)));
    return send(response, 200, await markAllRead.execute(recipient));
  }

  const server = createServer((request, response) => {
    const incomingId = header(request, "x-request-id");
    const requestId = incomingId && REQUEST_ID_PATTERN.test(incomingId) ? incomingId : randomUUID();
    const startedAt = performance.now();
    response.setHeader("X-Request-Id", requestId);
    response.once("finish", () => {
      const path = (request.url ?? "").split("?")[0];
      if (path === "/health" || path === "/health/ready") return;
      log({ level: "info", msg: "request", service: "notification-service", requestId, method: request.method, path, status: response.statusCode, durationMs: Math.round(performance.now() - startedAt) });
    });
    route(request, response, requestId).catch((error: unknown) => {
      if (error instanceof ServiceError) {
        return send(response, error.status, { error: { code: error.code, message: error.message, details: error.details } });
      }
      if (error instanceof URIError) {
        return send(response, 400, { error: { code: "validation_error", message: "id must be a valid ID", details: null } });
      }
      log({ level: "error", msg: "unhandled error", service: "notification-service", requestId, error: error instanceof Error ? error.message : String(error) });
      send(response, 500, { error: { code: "internal_error", message: "Unexpected error", details: null } });
    });
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  return server;
}
