import { beforeEach, describe, expect, it, vi } from 'vitest';

const { enforceRateLimitMock, getCurrentAppUserMock, fixedWindowMock, slidingWindowMock } =
  vi.hoisted(() => ({
    enforceRateLimitMock: vi.fn(),
    getCurrentAppUserMock: vi.fn(),
    fixedWindowMock: vi.fn().mockReturnValue({ kind: 'fixedWindow' }),
    slidingWindowMock: vi.fn().mockReturnValue({ kind: 'slidingWindow' }),
  }));

vi.mock('@upstash/ratelimit', () => {
  class MockRatelimit {
    static fixedWindow = fixedWindowMock;
    static slidingWindow = slidingWindowMock;
    limit = vi.fn();
    constructor() {}
  }
  return { Ratelimit: MockRatelimit };
});

vi.mock('@/lib/rate-limit/upstash', () => ({
  getRedis: vi.fn().mockReturnValue({}),
  sensitiveActionLimiter: { limit: vi.fn() },
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn().mockReturnValue('127.0.0.1'),
}));

vi.mock('@/lib/rate-limit/enforce', () => ({
  enforceRateLimit: enforceRateLimitMock,
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentAppUser: getCurrentAppUserMock,
}));

vi.mock('@/lib/auth/server', () => ({
  auth: {
    getSession: vi.fn().mockResolvedValue({
      data: { user: { id: '00000000-0000-4000-8000-000000000001', email: 'owner@example.test' } },
    }),
  },
}));

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
  cookies: vi.fn().mockResolvedValue({ get: vi.fn(), getAll: vi.fn().mockReturnValue([]) }),
}));

function makeEmptySelectDb() {
  const emptyPromise = Promise.resolve([]);
  const chain: Record<string, unknown> = {
    from: () => chain,
    where: () => chain,
    leftJoin: () => chain,
    innerJoin: () => chain,
    groupBy: () => chain,
    orderBy: () => chain,
    limit: () => emptyPromise,
    then: emptyPromise.then.bind(emptyPromise),
    catch: emptyPromise.catch.bind(emptyPromise),
    finally: emptyPromise.finally.bind(emptyPromise),
  };
  return {
    select: () => chain,
    execute: () => Promise.resolve({ rows: [] }),
  };
}

vi.mock('@/lib/db/client', () => ({
  db: makeEmptySelectDb(),
}));

describe('SPA-H1: server-rendered reads skip the default limiter and browser actions retain it', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    enforceRateLimitMock.mockResolvedValue({ allowed: true, degraded: false });
    vi.stubEnv('PLATFORM_ADMIN_USER_IDS', '00000000-0000-4000-8000-000000000001');
    getCurrentAppUserMock.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      business_id: 'biz-1',
      role: 'owner',
      email: 'owner@example.test',
      display_name: 'Owner',
    });
  });

  it('keeps the sliding window for the default action limiter', async () => {
    const { defaultActionLimiter, DEFAULT_ACTION_LIMIT } = await import('@/lib/rate-limit/limiters');
    defaultActionLimiter.limit('test-id');
    expect(slidingWindowMock).toHaveBeenCalledWith(DEFAULT_ACTION_LIMIT, '60 s');
    expect(fixedWindowMock).not.toHaveBeenCalled();
  });

  it('keeps the default limiter on browser-invoked reads', async () => {
    const { getNextSequenceForDate } = await import('@/lib/actions/invoices/get-next-sequence');
    const { getNotificationSettings } = await import('@/lib/actions/notifications/notification-settings');
    const { getBusinessSubscriptions } = await import('@/lib/actions/subscriptions/get-business-subscriptions');
    const { getTeam } = await import('@/lib/actions/team/get-team');
    enforceRateLimitMock.mockResolvedValue({ allowed: false, reason: 'limited', retryAfterSeconds: 5 });

    const results = await Promise.all([
      getNextSequenceForDate({ dateStr: '2026-04-01' }),
      getNotificationSettings({}),
      getBusinessSubscriptions({ business_id: '00000000-0000-4000-8000-000000000002' }),
      getTeam({}),
    ]);

    expect(results.map((result) => result.success ? 'OK' : result.error.code)).toEqual([
      'RATE_LIMITED', 'RATE_LIMITED', 'RATE_LIMITED', 'RATE_LIMITED',
    ]);
    expect(enforceRateLimitMock).toHaveBeenCalledTimes(4);
  });

  it('skips enforceRateLimit for dashboard & reports read-only RSC queries while keeping auth intact', async () => {
    const { getDashboardStats } = await import('@/lib/actions/reports/get-dashboard-stats');
    const { getRecentInvoices } = await import('@/lib/actions/reports/get-recent-invoices');
    const { getSalesByPeriod } = await import('@/lib/actions/reports/get-sales-by-period');
    const { getSalesByFinancialYear } = await import('@/lib/actions/reports/get-sales-by-financial-year');
    const { getTopCustomers } = await import('@/lib/actions/reports/get-top-customers');
    const { getTopProducts } = await import('@/lib/actions/reports/get-top-products');

    const results = await Promise.all([
      getDashboardStats({}),
      getRecentInvoices({ limit: 3 }),
      getSalesByPeriod({ startDate: '2026-04-01', endDate: '2026-04-30' }),
      getSalesByFinancialYear({}),
      getTopCustomers({ startDate: '2026-04-01', endDate: '2026-04-30', limit: 3 }),
      getTopProducts({ startDate: '2026-04-01', endDate: '2026-04-30', limit: 3 }),
    ]);

    expect(results.every((r) => r.success)).toBe(true);
    expect(getCurrentAppUserMock).toHaveBeenCalledTimes(6);
    expect(enforceRateLimitMock).not.toHaveBeenCalled();
  });

  it('skips enforceRateLimit for list & admin read-only queries while preserving platform admin guard', async () => {
    const { listInvoices } = await import('@/lib/actions/invoices/list-invoices');
    const { listCustomers } = await import('@/lib/actions/customers/list-customers');
    const { listProducts } = await import('@/lib/actions/products/list-products');
    const { getAdminDashboardStats } = await import('@/lib/actions/subscriptions/get-admin-dashboard-stats');
    const { getAllUsers } = await import('@/lib/actions/subscriptions/get-all-users');

    const results = await Promise.all([
      listInvoices({}),
      listCustomers({}),
      listProducts({}),
      getAdminDashboardStats({}),
      getAllUsers({}),
    ]);

    expect(results.every((r) => r.success)).toBe(true);
    expect(enforceRateLimitMock).not.toHaveBeenCalled();
  });

  it('still blocks unauthenticated callers on read-only queries', async () => {
    getCurrentAppUserMock.mockResolvedValue(null);
    const { getDashboardStats } = await import('@/lib/actions/reports/get-dashboard-stats');
    const res = await getDashboardStats({});
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.code).toBe('NO_APP_USER');
    }
    expect(enforceRateLimitMock).not.toHaveBeenCalled();
  });
});
