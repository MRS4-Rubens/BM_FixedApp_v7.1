import { beforeEach, describe, expect, it, vi } from 'vitest';

const { selectResults, selectCalls, executeCalls, getCurrentAppUserMock } = vi.hoisted(() => ({
  selectResults: [] as unknown[][],
  selectCalls: [] as unknown[],
  executeCalls: [] as unknown[],
  getCurrentAppUserMock: vi.fn(),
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

vi.mock('@/lib/db/client', () => ({
  db: {
    select: (fields?: unknown) => {
      const idx = selectCalls.length;
      selectCalls.push(fields);
      const resultPromise = Promise.resolve(selectResults[idx] ?? []);
      const chain: Record<string, unknown> = {
        from: () => chain,
        where: () => chain,
        leftJoin: () => chain,
        innerJoin: () => chain,
        groupBy: () => chain,
        orderBy: () => chain,
        limit: () => resultPromise,
        then: resultPromise.then.bind(resultPromise),
        catch: resultPromise.catch.bind(resultPromise),
        finally: resultPromise.finally.bind(resultPromise),
      };
      return chain;
    },
    execute: (query: unknown) => {
      executeCalls.push(query);
      return Promise.resolve({
        rows: [{ outstanding: 25000, overdue_count: 2, overdue_amount: 12000 }],
      });
    },
  },
}));

describe('SPA-H3: collapsed & parallelized query counts and accuracy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectResults.length = 0;
    selectCalls.length = 0;
    executeCalls.length = 0;
    vi.stubEnv('PLATFORM_ADMIN_USER_IDS', '00000000-0000-4000-8000-000000000001');
    getCurrentAppUserMock.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      business_id: '00000000-0000-4000-8000-000000000002',
      role: 'owner',
      email: 'owner@example.test',
      display_name: 'Owner',
    });
  });

  it('getDashboardStats runs 2 select queries + 1 execute query (3 total) and subtracts credit notes', async () => {
    selectResults.push(
      [{ month_rev: 150000, fy_rev: 900000, finalized_count: 12, draft_count: 3 }],
      [{ month_cn_rev: 20000, fy_cn_rev: 50000 }],
    );

    const { getDashboardStats } = await import('@/lib/actions/reports/get-dashboard-stats');
    const res = await getDashboardStats({});

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.revenueThisMonthPaise).toBe(130000);
      expect(res.data.revenueThisFyPaise).toBe(850000);
      expect(res.data.totalInvoicesCount).toBe(12);
      expect(res.data.draftInvoicesCount).toBe(3);
      expect(res.data.outstandingAmountPaise).toBe(25000);
      expect(res.data.overdueCount).toBe(2);
      expect(res.data.overdueAmountPaise).toBe(12000);
    }
    expect(selectCalls).toHaveLength(2);
    expect(executeCalls).toHaveLength(1);
  });

  it('getAdminDashboardStats runs 5 parallel select queries and maps plan distribution', async () => {
    selectResults.push(
      [{ totalBusinesses: 42, activeSubscriptions: 15 }],
      [{ totalRevenuePaise: 499000, pendingRequestsCount: 4 }],
      [{ count: 310 }],
      [
        { plan: 'free', count: 20 },
        { plan: 'essentials', count: 10 },
        { plan: 'professional', count: 5 },
        { plan: 'trial', count: 7 },
      ],
      [],
    );

    const { getAdminDashboardStats } = await import('@/lib/actions/subscriptions/get-admin-dashboard-stats');
    const res = await getAdminDashboardStats({});

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.totalBusinesses).toBe(42);
      expect(res.data.activeSubscriptions).toBe(15);
      expect(res.data.totalRevenuePaise).toBe(499000);
      expect(res.data.pendingRequestsCount).toBe(4);
      expect(res.data.platformInvoiceCount).toBe(310);
      expect(res.data.planDistribution).toEqual({
        trial: 7,
        free: 20,
        essentials: 10,
        professional: 5,
      });
      expect(res.data.monthlyRevenue).toHaveLength(6);
    }
    expect(selectCalls).toHaveLength(5);
  });

  it('loadCreditContext dispatches all 3 queries concurrently before awaiting resolution', async () => {
    const resolvers: Array<(rows: unknown[]) => void> = [];
    const mockExecutor = {
      select: () => {
        const p = new Promise<unknown[]>((resolve) => {
          resolvers.push(resolve);
        });
        const chain: Record<string, unknown> = {
          from: () => chain,
          where: () => chain,
          innerJoin: () => chain,
          orderBy: () => p,
          then: p.then.bind(p),
          catch: p.catch.bind(p),
          finally: p.finally.bind(p),
        };
        return chain;
      },
    };

    const { loadCreditContext } = await import('@/lib/actions/_shared/credit-note-context');
    const promise = loadCreditContext(mockExecutor as unknown as Parameters<typeof loadCreditContext>[0], {
      businessId: 'biz-1',
      invoiceId: 'inv-1',
    });

    // All 3 queries should already be in-flight without waiting for earlier ones
    expect(resolvers).toHaveLength(3);
    resolvers[0]([]);
    resolvers[1]([]);
    resolvers[2]([{ total: 0 }]);

    const ctx = await promise;
    expect(ctx.invoiceExactTotalPaise).toBe(0);
    expect(ctx.otherCreditNotesGrandPaise).toBe(0);
    expect(ctx.otherCreditNotesExactPaise).toBe(0);
  });
});
