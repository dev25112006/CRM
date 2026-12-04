import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadConfig } from "./infrastructure/config.js";
import { CoreApiTenantContextResolver } from "./infrastructure/core-api-tenant-context.js";
import { PgNotificationRepository } from "./infrastructure/pg-notification-repository.js";
import { resolvePostgresConnection } from "./infrastructure/postgres-url.js";
import { createHttpServer } from "./presentation/http-server.js";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
// Walk up from src/ (dev) or dist/src/ (build) to the repository's shared .env.
const envPath = Array.from({ length: 7 }, (_, depth) => resolve(moduleDirectory, ...Array(depth + 1).fill(".."), ".env")).find(existsSync);
dotenv.config(envPath ? { path: envPath } : {});

const log = (entry: Record<string, unknown>) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));

const config = loadConfig();
const pool = new pg.Pool({
  connectionString: resolvePostgresConnection(config.databaseUrl, config.nodeEnv),
  max: config.dbPoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});
pool.on("error", (error) => log({ level: "error", msg: "idle database client error", service: "notification-service", error: error.message }));

const server = createHttpServer({
  repository: new PgNotificationRepository(pool),
  tenantContext: new CoreApiTenantContextResolver(config.coreApiUrl, config.coreApiTimeoutMs),
  log,
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log({ level: "info", msg: "shutting down", service: "notification-service", signal });
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(async () => {
    await pool.end().catch(() => undefined);
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

server.listen(config.port, config.host, () => {
  log({ level: "info", msg: "listening", service: "notification-service", host: config.host, port: config.port });
});
