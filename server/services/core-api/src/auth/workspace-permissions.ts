import { ForbiddenException } from "@nestjs/common";
import { HttpRequest } from "../common/http.types.js";

export const workspacePermissions = [
  "leads.view",
  "leads.create",
  "leads.update",
  "leads.assign",
  "leads.archive",
  "tasks.view",
  "tasks.create",
  "tasks.update",
  "tasks.assign",
  "tasks.archive",
  "field_work.view",
  "field_work.schedule",
  "field_work.update",
  "activities.view",
  "activities.create",
  "activities.update",
  "activities.assign",
  "activities.archive",
] as const;

export type WorkspacePermission = (typeof workspacePermissions)[number];

export function hasWorkspaceModule(request: HttpRequest, module: string): boolean {
  return request.enabledModules === undefined || request.enabledModules.includes(module);
}

export function requireWorkspaceModule(request: HttpRequest, module: string): void {
  if (!hasWorkspaceModule(request, module)) {
    throw new ForbiddenException({
      code: "module_disabled",
      message: `The ${module} module is not enabled for this workspace.`,
    });
  }
}

const profilePermissions: Record<string, readonly WorkspacePermission[]> = {
  owner: workspacePermissions,
  admin: workspacePermissions,
  sales_manager: workspacePermissions,
  sales_rep: [
    "leads.view", "leads.create", "leads.update",
    "tasks.view", "tasks.create", "tasks.update",
    "field_work.view", "field_work.schedule", "field_work.update",
    "activities.view", "activities.create", "activities.update",
  ],
  read_only: ["leads.view", "tasks.view", "field_work.view", "activities.view"],
};

export function permissionsForProfile(profile: string): readonly WorkspacePermission[] {
  return profilePermissions[profile.toLowerCase()] ?? [];
}

export function hasWorkspacePermission(request: HttpRequest, permission: WorkspacePermission): boolean {
  if (request.organizationRole === "owner") return true;
  if (request.workspacePermissions) return request.workspacePermissions.includes(permission);
  if (request.organizationRole === "admin") return true;
  return permissionsForProfile(request.organizationRole ?? "").includes(permission);
}

export function requireWorkspacePermission(request: HttpRequest, permission: WorkspacePermission): void {
  if (!hasWorkspacePermission(request, permission)) {
    throw new ForbiddenException({
      code: "forbidden",
      message: `Your workspace role does not allow ${permission.replace(".", " ")}.`,
    });
  }
}
