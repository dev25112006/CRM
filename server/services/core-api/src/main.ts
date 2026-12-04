import dotenv from "dotenv";
import "reflect-metadata";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NestFactory } from "@nestjs/core";
import { RequestMethod } from "@nestjs/common";
import { AppModule } from "./app.module.js";
import { HttpExceptionFilter } from "./common/http-exception.filter.js";
import { getWebOrigin } from "./common/web-origin.js";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
// Walk up from src/ (dev) or dist/src/ (build) to the repository's shared .env.
const envPath = Array.from({ length: 7 }, (_, depth) => resolve(moduleDirectory, ...Array(depth + 1).fill(".."), ".env"))
  .find(existsSync);
dotenv.config(envPath ? { path: envPath } : {});

async function bootstrap() {
  const webOrigin = getWebOrigin();
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.use((_request: unknown, response: { setHeader(name: string, value: string): void }, next: () => void) => {
    response.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    response.setHeader("Cache-Control", "no-store");
    if (process.env.NODE_ENV === "production") {
      response.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    next();
  });
  app.enableCors({ origin: webOrigin, credentials: false });
  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (!Number.isSafeInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error("TRUST_PROXY_HOPS must be a non-negative integer");
  }
  app.getHttpAdapter().getInstance().set("trust proxy", trustedProxyHops);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.setGlobalPrefix("api/v1", { exclude: [
    { path: "internal/v1/tenants/provision", method: RequestMethod.POST },
    { path: "internal/v1/provisioning/:requestId", method: RequestMethod.GET },
    { path: "internal/v1/provisioning/:requestId/activation-email/retry", method: RequestMethod.POST },
  ] });
  const defaultHost = process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1";
  await app.listen(Number(process.env.API_PORT ?? process.env.PORT ?? 4000), process.env.API_HOST?.trim() || defaultHost);
}

void bootstrap();
