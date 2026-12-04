import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import { Public } from "../auth/public.decorator.js";
import { PrismaService } from "../prisma/prisma.service.js";

@Controller("health")
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Liveness: the process is up. Does not touch dependencies. */
  @Public()
  @Get()
  getHealth() {
    return { status: "ok" };
  }

  /** Readiness: the database answers. Connection details are never exposed. */
  @Public()
  @Get("ready")
  async getReadiness() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ code: "service_unavailable", message: "Database is unavailable" });
    }
    return { status: "ready" };
  }
}
