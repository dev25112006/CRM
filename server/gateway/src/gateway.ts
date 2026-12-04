import { randomUUID } from "node:crypto";
import { Agent, createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export type Upstream = { name: string; origin: string; healthPath: string };
export type Route = { prefix: string; upstream: Upstream };

export type GatewayOptions = {
  /** First matching prefix wins; unmatched requests go to defaultUpstream. */
  routes: Route[];
  defaultUpstream: Upstream;
  upstreamTimeoutMs: number;
  log?: (entry: Record<string, unknown>) => void;
};

// RFC 9110 hop-by-hop headers must not be forwarded by a proxy.
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,100}$/;

function matchesPrefix(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}

export function selectUpstream(path: string, options: Pick<GatewayOptions, "routes" | "defaultUpstream">): Upstream {
  return options.routes.find((route) => matchesPrefix(path, route.prefix))?.upstream ?? options.defaultUpstream;
}

function forwardedRequestHeaders(request: IncomingMessage, requestId: string) {
  const headers: Record<string, string | string[]> = {};
  const connectionTokens = String(request.headers.connection ?? "").split(",").map((token) => token.trim().toLowerCase());
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP_BY_HOP.has(name) || connectionTokens.includes(name) || name === "host") continue;
    headers[name] = value;
  }
  const remote = request.socket.remoteAddress;
  const forwardedFor = [request.headers["x-forwarded-for"], remote].filter(Boolean).join(", ");
  if (forwardedFor) headers["x-forwarded-for"] = forwardedFor;
  headers["x-request-id"] = requestId;
  return headers;
}

function sendError(response: ServerResponse, status: number, code: string, message: string) {
  if (response.headersSent) return response.destroy();
  const payload = JSON.stringify({ error: { code, message, details: null } });
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload), "Cache-Control": "no-store" });
  response.end(payload);
}

async function checkUpstream(upstream: Upstream, timeoutMs: number) {
  try {
    const response = await fetch(new URL(upstream.healthPath, upstream.origin), { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok;
  } catch {
    return false;
  }
}

export function createGateway(options: GatewayOptions): Server {
  const log = options.log ?? (() => {});
  const agent = new Agent({ keepAlive: true, maxSockets: 256 });
  const upstreams = [options.defaultUpstream, ...options.routes.map((route) => route.upstream)]
    .filter((upstream, index, all) => all.findIndex((other) => other.name === upstream.name) === index);

  function proxy(request: IncomingMessage, response: ServerResponse, requestId: string) {
    // Only origin-form targets are accepted; "//host/path" must never be able to redirect the proxy to another host.
    if (!request.url?.startsWith("/") || request.url.startsWith("//")) {
      return sendError(response, 400, "bad_request", "Invalid request target");
    }
    const requested = new URL(request.url, "http://gateway.invalid");
    const upstream = selectUpstream(requested.pathname, options);
    const target = new URL(`${requested.pathname}${requested.search}`, upstream.origin);
    const startedAt = performance.now();
    const upstreamRequest = httpRequest(
      target,
      { agent, method: request.method, headers: forwardedRequestHeaders(request, requestId), timeout: options.upstreamTimeoutMs },
      (upstreamResponse) => {
        const headers: Record<string, string | string[]> = {};
        for (const [name, value] of Object.entries(upstreamResponse.headers)) {
          if (value !== undefined && !HOP_BY_HOP.has(name)) headers[name] = value;
        }
        headers["x-request-id"] = requestId;
        response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.statusMessage, headers);
        upstreamResponse.pipe(response);
        upstreamResponse.once("end", () => {
          log({ level: "info", msg: "proxied", service: "gateway", requestId, upstream: upstream.name, method: request.method, path: (request.url ?? "").split("?")[0], status: upstreamResponse.statusCode, durationMs: Math.round(performance.now() - startedAt) });
        });
      },
    );
    upstreamRequest.once("timeout", () => upstreamRequest.destroy(Object.assign(new Error("upstream timeout"), { code: "ETIMEDOUT_GATEWAY" })));
    upstreamRequest.once("error", (error: NodeJS.ErrnoException) => {
      const timedOut = error.code === "ETIMEDOUT_GATEWAY";
      log({ level: "error", msg: timedOut ? "upstream timeout" : "upstream error", service: "gateway", requestId, upstream: upstream.name, code: error.code });
      sendError(response, timedOut ? 504 : 502, timedOut ? "gateway_timeout" : "bad_gateway", timedOut ? "The service took too long to respond" : "The service is unavailable");
    });
    // A client that disconnects early must not leave the upstream request running.
    response.once("close", () => { if (!response.writableFinished) upstreamRequest.destroy(); });
    request.pipe(upstreamRequest);
  }

  const server = createServer((request, response) => {
    const incomingId = request.headers["x-request-id"];
    const requestId = typeof incomingId === "string" && REQUEST_ID_PATTERN.test(incomingId) ? incomingId : randomUUID();
    const path = (request.url ?? "").split("?")[0];
    if (request.method === "GET" && path === "/health") {
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return void response.end(JSON.stringify({ status: "ok", service: "gateway" }));
    }
    if (request.method === "GET" && path === "/health/ready") {
      void Promise.all(upstreams.map(async (upstream) => [upstream.name, await checkUpstream(upstream, 2000)] as const)).then((entries) => {
        const ready = entries.every(([, ok]) => ok);
        response.writeHead(ready ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ status: ready ? "ready" : "degraded", upstreams: Object.fromEntries(entries.map(([name, ok]) => [name, ok ? "up" : "down"])) }));
      });
      return;
    }
    proxy(request, response, requestId);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.on("close", () => agent.destroy());
  return server;
}
