import type { RequestCredentials, TenantContextResolver } from "../application/ports.js";
import { ServiceError, type Recipient } from "../domain/notification.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Asks the core API to verify the caller. Only the session cookie, tenant header
 * and Origin are forwarded, and unsafe methods are verified with POST so the core
 * API applies the same CSRF checks it applies to its own mutating routes.
 */
export class CoreApiTenantContextResolver implements TenantContextResolver {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async resolve(credentials: RequestCredentials): Promise<Recipient> {
    const unsafe = !SAFE_METHODS.has(credentials.method);
    const headers: Record<string, string> = { accept: "application/json", "x-request-id": credentials.requestId };
    if (credentials.sessionCookie) headers.cookie = `myr_session=${credentials.sessionCookie}`;
    if (credentials.organizationId) headers["x-organization-id"] = credentials.organizationId;
    if (credentials.origin) headers.origin = credentials.origin;

    const response = await this.callWithOneRetry(`${this.baseUrl}/tenant-context`, { method: unsafe ? "POST" : "GET", headers });
    const body = await response.json().catch(() => null) as unknown;
    if (response.ok) {
      const data = (body as { data?: { userId?: unknown; organizationId?: unknown } } | null)?.data;
      if (typeof data?.userId === "string" && typeof data.organizationId === "string") {
        return { userId: data.userId, organizationId: data.organizationId };
      }
      throw new ServiceError(503, "service_unavailable", "Identity service returned an invalid response");
    }
    if (response.status >= 400 && response.status < 500) {
      const error = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
      if (typeof error?.code === "string" && typeof error.message === "string") {
        throw new ServiceError(response.status, error.code, error.message, error.details ?? null);
      }
    }
    throw new ServiceError(503, "service_unavailable", "Identity service is unavailable");
  }

  private async callWithOneRetry(url: string, init: RequestInit): Promise<Response> {
    // Verification is idempotent, so a single retry on a transport failure is safe.
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs), redirect: "error" });
      } catch {
        if (attempt >= 1) throw new ServiceError(503, "service_unavailable", "Identity service is unavailable");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
}
