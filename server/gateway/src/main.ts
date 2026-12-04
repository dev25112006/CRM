import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGateway, type Upstream } from "./gateway.js";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
// Walk up from src/ (dev) or dist/src/ (build) to the repository's shared .env.
const envPath = Array.from({ length: 7 }, (_, depth) => resolve(moduleDirectory, ...Array(depth + 1).fill(".."), ".env")).find(existsSync);
dotenv.config(envPath ? { path: envPath } : {});

function origin(name: string, fallback: string) {
  const value = (process.env[name]?.trim() || fallback).replace(/\/+$/, "");
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }
}

function positiveInteger(name: string, fallback: number) {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

const log = (entry: Record<string, unknown>) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));

const coreApi: Upstream = { name: "core-api", origin: origin("CORE_API_ORIGIN", `http://127.0.0.1:${process.env.API_PORT || 4000}`), healthPath: "/api/v1/health/ready" };
const notifications: Upstream = { name: "notification-service", origin: origin("NOTIFICATION_SERVICE_ORIGIN", `http://127.0.0.1:${process.env.NOTIFICATION_SERVICE_PORT || 4100}`), healthPath: "/health/ready" };

const server = createGateway({
  routes: [{ prefix: "/api/v1/notifications", upstream: notifications }],
  defaultUpstream: coreApi,
  upstreamTimeoutMs: positiveInteger("GATEWAY_UPSTREAM_TIMEOUT_MS", 30_000),
  log,
});

const host = process.env.GATEWAY_HOST?.trim() || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const port = positiveInteger("GATEWAY_PORT", 8080);

let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log({ level: "info", msg: "shutting down", service: "gateway", signal });
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

server.listen(port, host, () => log({ level: "info", msg: "listening", service: "gateway", host, port }));
