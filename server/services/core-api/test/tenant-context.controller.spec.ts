import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import { TenantContextController } from "../src/tenant-context/tenant-context.controller.js";

const base = { headers: {}, params: {}, path: "/api/v1/tenant-context" };

describe("TenantContextController", () => {
  it("returns only the identity and role verified by the global guards", () => {
    const controller = new TenantContextController();
    const request = { ...base, userId: "user-a", orgId: "org-a", organizationRole: "sales_rep" as const, token: "secret", enabledModules: ["leads"] };
    assert.deepEqual(controller.getContext(request), { data: { userId: "user-a", organizationId: "org-a", role: "sales_rep" } });
    assert.deepEqual(controller.verifyUnsafeRequest(request), controller.getContext(request));
  });

  it("rejects requests that the guards did not scope to an organization", () => {
    const controller = new TenantContextController();
    assert.throws(() => controller.getContext({ ...base, userId: "user-a" }), UnauthorizedException);
  });
});
