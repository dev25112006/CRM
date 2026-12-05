import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { hasWorkspacePermission, requireWorkspacePermission } from "../src/auth/workspace-permissions.js";

function request(role: string, workspacePermissions?: string[]) {
  return {
    userId: "user-a",
    orgId: "org-a",
    organizationRole: role,
    workspacePermissions,
    headers: {},
    params: {},
    path: "/api/v1/tasks",
  };
}

describe("workspace permissions", () => {
  it("uses profile defaults unless a custom role provides an explicit permission set", () => {
    assert.equal(hasWorkspacePermission(request("sales_rep"), "tasks.view"), true);
    assert.equal(hasWorkspacePermission(request("sales_rep"), "tasks.assign"), false);
    assert.equal(hasWorkspacePermission(request("sales_rep", []), "tasks.view"), false);
    assert.equal(hasWorkspacePermission(request("sales_rep", ["tasks.assign"]), "tasks.assign"), true);
  });

  it("rejects a task mutation outside the explicit custom-role grant", () => {
    assert.throws(
      () => requireWorkspacePermission(request("sales_rep", ["tasks.view"]), "tasks.update"),
      ForbiddenException,
    );
  });
});
