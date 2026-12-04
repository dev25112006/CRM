import { Controller, Get, Post, Req, UnauthorizedException } from "@nestjs/common";
import { HttpRequest } from "../common/http.types.js";

/**
 * Lets extracted services (for example the notification service) resolve the
 * caller's verified tenant scope. The global AuthGuard and OrgGuard run first,
 * so session, membership, workspace status and subscription checks stay in one
 * place. POST is accepted so unsafe downstream requests get the same
 * Origin/CSRF verification they had in this API.
 */
@Controller("tenant-context")
export class TenantContextController {
  @Get()
  getContext(@Req() request: HttpRequest) {
    return this.resolve(request);
  }

  @Post()
  verifyUnsafeRequest(@Req() request: HttpRequest) {
    return this.resolve(request);
  }

  private resolve(request: HttpRequest) {
    if (!request.userId || !request.orgId || !request.organizationRole) {
      throw new UnauthorizedException({ code: "unauthorized", message: "Authenticated organization context required" });
    }
    return { data: { userId: request.userId, organizationId: request.orgId, role: request.organizationRole } };
  }
}
