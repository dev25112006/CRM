import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ServiceUnavailableException } from "@nestjs/common";
import { HealthController } from "../src/health/health.controller.js";

describe("HealthController", () => {
  it("reports liveness without touching the database", () => {
    const controller = new HealthController({ $queryRaw: () => { throw new Error("must not be called"); } } as never);
    assert.deepEqual(controller.getHealth(), { status: "ok" });
  });

  it("reports readiness when the database answers", async () => {
    const controller = new HealthController({ $queryRaw: async () => [{ "?column?": 1 }] } as never);
    assert.deepEqual(await controller.getReadiness(), { status: "ready" });
  });

  it("returns 503 without leaking the database error when it does not", async () => {
    const controller = new HealthController({ $queryRaw: async () => { throw new Error("connect ECONNREFUSED 10.0.0.5:5432"); } } as never);
    await assert.rejects(controller.getReadiness(), (error: unknown) =>
      error instanceof ServiceUnavailableException && !JSON.stringify(error.getResponse()).includes("10.0.0.5"));
  });
});
