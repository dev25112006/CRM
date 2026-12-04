export type Config = {
  nodeEnv: string | undefined;
  host: string;
  port: number;
  databaseUrl: string;
  coreApiUrl: string;
  coreApiTimeoutMs: number;
  dbPoolMax: number;
};

function positiveInteger(name: string, value: string | undefined, fallback: number) {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required to start the notification service");
  const coreApiUrl = (env.CORE_API_URL?.trim() || "http://127.0.0.1:4000/api/v1").replace(/\/+$/, "");
  try {
    new URL(coreApiUrl);
  } catch {
    throw new Error("CORE_API_URL must be an absolute URL");
  }
  const nodeEnv = env.NODE_ENV;
  return {
    nodeEnv,
    host: env.NOTIFICATION_SERVICE_HOST?.trim() || (nodeEnv === "production" ? "0.0.0.0" : "127.0.0.1"),
    port: positiveInteger("NOTIFICATION_SERVICE_PORT", env.NOTIFICATION_SERVICE_PORT, 4100),
    databaseUrl,
    coreApiUrl,
    coreApiTimeoutMs: positiveInteger("CORE_API_TIMEOUT_MS", env.CORE_API_TIMEOUT_MS, 5000),
    dbPoolMax: positiveInteger("NOTIFICATION_DB_POOL_MAX", env.NOTIFICATION_DB_POOL_MAX, 5),
  };
}
