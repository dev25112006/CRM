import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { createHash, scryptSync, randomBytes } from 'node:crypto';
import { AuthController } from '../src/auth/auth.controller.js';
import { AuthRateLimitService } from '../src/auth/auth-rate-limit.service.js';

const authRateLimits = { assertAllowed: async () => undefined };
const emailService = {
  isConfigured: () => false,
  sendVerification: async () => undefined,
  sendPasswordReset: async () => undefined,
};

const securitySettings = {
  failedLoginLockoutEnabled: false,
  deviceRestrictionsEnabled: false,
  maxFailedLoginAttempts: 5,
  lockoutDurationMinutes: 15,
  sessionLifetimeMinutes: 60,
};

function loginPrisma(user: ReturnType<typeof makeUser>, onSessionCreate: () => void = () => {}) {
  return {
    user: { findUnique: async () => user },
    globalSecuritySettings: {
      upsert: async () => securitySettings,
      findUnique: async () => securitySettings,
    },
    subscriptionPlan: { findUnique: async () => null },
    $transaction: async (operation: (transaction: unknown) => Promise<unknown>) => operation({
      $queryRaw: async () => [],
      session: { count: async () => 0, create: async () => { onSessionCreate(); } },
    }),
  };
}

function makeHash(password: string) {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function makeUser(email: string, password: string, orgId = 'org-active') {
  return {
    id: `user-${email}`,
    email,
    name: email.split('@')[0],
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    passwordHash: makeHash(password),
    memberships: [{ organization: { id: orgId, name: 'Demo Workspace' }, role: 'OWNER', status: 'ACTIVE', createdAt: new Date() }],
  };
}

const accounts = [
  { email: 'maya@studionorth.co', password: 'password123' },
  { email: 'admin@myrcrm.local', password: 'MyrAdmin123!' },
  { email: 'pending@myrcrm.local', password: 'PendingDemo123!' },
  { email: 'expired@myrcrm.local', password: 'ExpiredDemo123!' },
];

describe('AuthController login', () => {
  it('lets a user sign out one active device and sign in when the device limit is reached', async () => {
    const user = {
      ...makeUser('owner@example.com', 'password123'),
      memberships: [{
        organization: { id: 'org-active', name: 'Demo Workspace', subscriptionPlan: 'team' },
        role: 'OWNER',
        status: 'ACTIVE',
      }],
    };
    const firstDeviceHash = 'device-hash-a';
    const activeSessions = [
      { id: '11111111-1111-4111-8111-111111111111', deviceHash: firstDeviceHash, deviceLabel: 'Chrome on Windows', lastSeenAt: new Date('2026-12-01T10:00:00Z'), revokedAt: null, expiresAt: new Date(Date.now() + 60_000) },
      { id: '22222222-2222-4222-8222-222222222222', deviceHash: firstDeviceHash, deviceLabel: 'Chrome on Windows', lastSeenAt: new Date('2026-12-01T09:00:00Z'), revokedAt: null, expiresAt: new Date(Date.now() + 60_000) },
      { id: '33333333-3333-4333-8333-333333333333', deviceHash: 'device-hash-b', deviceLabel: 'Safari on macOS', lastSeenAt: new Date('2026-12-02T10:00:00Z'), revokedAt: null, expiresAt: new Date(Date.now() + 60_000) },
    ];
    const createdSessions: unknown[] = [];
    let rawQueryCount = 0;
    const transaction = {
      $queryRaw: async () => {
        rawQueryCount += 1;
        if (rawQueryCount % 2 === 1) return [{ acquired: true }];
        const devices = new Set(activeSessions.filter((session) => !session.revokedAt).map((session) => session.deviceHash));
        return [{ active_devices: BigInt(devices.size) }];
      },
      session: {
        count: async ({ where }: { where: { deviceHash: string } }) =>
          activeSessions.filter((session) => !session.revokedAt && session.deviceHash === where.deviceHash).length,
        findFirst: async ({ where }: { where: { id: string } }) =>
          activeSessions.find((session) => session.id === where.id && !session.revokedAt) ?? null,
        findMany: async () => activeSessions.filter((session) => !session.revokedAt),
        updateMany: async ({ where, data }: { where: { deviceHash: string | null }; data: { revokedAt: Date } }) => {
          let count = 0;
          for (const session of activeSessions) {
            if (!session.revokedAt && session.deviceHash === where.deviceHash) {
              session.revokedAt = data.revokedAt;
              count += 1;
            }
          }
          return { count };
        },
        create: async ({ data }: { data: unknown }) => { createdSessions.push(data); },
      },
    };
    const prisma = {
      user: { findUnique: async () => user },
      globalSecuritySettings: {
        upsert: async () => ({ ...securitySettings, deviceRestrictionsEnabled: true }),
        findUnique: async () => ({ ...securitySettings, deviceRestrictionsEnabled: true }),
      },
      subscriptionPlan: { findUnique: async () => ({ maxDevicesPerUser: 2, deviceRestrictionEnabled: true }) },
      organizationSubscriptionPlanOverride: { findUnique: async () => null },
      $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(transaction),
    };
    const controller = new AuthController(prisma as never, emailService as never);
    const deviceToken = 'n'.repeat(43);
    const request = { headers: { cookie: `myr_device=${deviceToken}` } } as never;
    const response = { cookie: () => {} };

    let limitError: unknown;
    try {
      await controller.login({ email: user.email, password: 'password123' }, request, response as never);
    } catch (error) {
      limitError = error;
    }
    assert.ok(limitError instanceof ConflictException);
    const errorResponse = limitError.getResponse() as { details: { devices: Array<{ sessionId: string }> } };
    assert.equal(errorResponse.details.devices.length, 2);

    const result = await controller.login({
      email: user.email,
      password: 'password123',
      revokeDeviceSessionId: '11111111-1111-4111-8111-111111111111',
    }, request, response as never);

    assert.equal(result.user.email, user.email);
    assert.equal(activeSessions[0].revokedAt instanceof Date, true);
    assert.equal(activeSessions[1].revokedAt instanceof Date, true);
    assert.equal(activeSessions[2].revokedAt, null);
    assert.equal(createdSessions.length, 1);
    assert.equal(activeSessions.filter((session) => !session.revokedAt).length, 1);
    assert.equal((createdSessions[0] as { deviceHash: string }).deviceHash, createHash('sha256').update(deviceToken).digest('hex'));
  });

  it('redirect metadata identifies the configured platform admin without a workspace membership', async () => {
    const previousPrimary = process.env.PLATFORM_ADMIN_EMAIL;
    const previousLegacy = process.env.PLATFORM_ADMIN_EMAILS;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.PLATFORM_ADMIN_EMAIL = ' ';
    process.env.PLATFORM_ADMIN_EMAILS = ' admin@myrcrm.com ';
    process.env.NODE_ENV = 'production';
    try {
      const user = makeUser('admin@myrcrm.com', 'password123');
      user.memberships = [];
      const prisma = loginPrisma(user);
      const controller = new AuthController(prisma as never, emailService as never);
      const httpResponse = { cookie: () => {} };

      const result = await controller.login(
        { email: 'admin@myrcrm.com', password: 'password123' },
        { headers: {} } as never,
        httpResponse as never,
      );

      assert.equal(result.isPlatformAdmin, true);
      assert.equal(result.organization, undefined);
    } finally {
      if (previousPrimary === undefined) delete process.env.PLATFORM_ADMIN_EMAIL;
      else process.env.PLATFORM_ADMIN_EMAIL = previousPrimary;
      if (previousLegacy === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
      else process.env.PLATFORM_ADMIN_EMAILS = previousLegacy;
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  for (const account of accounts) {
    it(`logs in ${account.email}`, async () => {
      const user = makeUser(account.email, account.password);
      let sessionCreated = false;
      const prisma = loginPrisma(user, () => { sessionCreated = true; });
      const controller = new AuthController(prisma as never, emailService as never);
      let cookieOptions: { httpOnly: boolean } | undefined;
      const httpResponse = { cookie: (_name: string, _value: string, options: { httpOnly: boolean }) => { cookieOptions = options; } };
      const result = await controller.login({ email: account.email, password: account.password }, { headers: {} } as never, httpResponse as never);
      assert.equal(result.user.email, account.email);
      assert.equal(typeof result.expiresAt, 'string');
      assert.equal(cookieOptions?.httpOnly, true);
      assert.ok(sessionCreated);
    });
  }

  it('rejects invalid credentials', async () => {
    const user = makeUser('maya@studionorth.co', 'password123');
    const prisma = loginPrisma(user);
    const controller = new AuthController(prisma as never, emailService as never);
    const httpResponse = { cookie: () => {} };
    await assert.rejects(
      () => controller.login({ email: 'maya@studionorth.co', password: 'wrong' }, { headers: {} } as never, httpResponse as never),
      UnauthorizedException,
    );
  });
});
