import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  getRequestSessionMock,
  enforceRateLimitMock,
  buildGstr1Mock,
  buildItrMock,
  buildSalesRegisterMock,
  dbSelectCalls,
} = vi.hoisted(() => ({
  getRequestSessionMock: vi.fn(),
  enforceRateLimitMock: vi.fn(),
  buildGstr1Mock: vi.fn(),
  buildItrMock: vi.fn(),
  buildSalesRegisterMock: vi.fn(),
  dbSelectCalls: [] as unknown[],
}));

vi.mock('@/lib/auth/request-session', () => ({
  getRequestSession: getRequestSessionMock,
}));

vi.mock('@/lib/rate-limit/enforce', () => ({
  enforceRateLimit: enforceRateLimitMock,
}));

vi.mock('@/lib/rate-limit/upstash', () => ({
  exportLimiter: { limit: vi.fn() },
}));

vi.mock('@/lib/actions/reports/get-gstr1-data', () => ({
  buildGstr1ExportData: buildGstr1Mock,
}));

vi.mock('@/lib/actions/reports/get-itr-data', () => ({
  buildItrExportData: buildItrMock,
}));

vi.mock('@/lib/actions/reports/get-export-data', () => ({
  buildSalesRegisterExportData: buildSalesRegisterMock,
}));

vi.mock('@/lib/excel/build-gstr1-report', () => ({
  writeGstr1Workbook: vi.fn(async (_data, stream: NodeJS.WritableStream) => {
    stream.end();
  }),
}));

vi.mock('@/lib/excel/build-itr-report', () => ({
  writeItrReportWorkbook: vi.fn(async (_data, stream: NodeJS.WritableStream) => {
    stream.end();
  }),
}));

vi.mock('@/lib/excel/build-hsn-report', () => ({
  writeHsnWorkbook: vi.fn(async (_data, stream: NodeJS.WritableStream) => {
    stream.end();
  }),
}));

vi.mock('@/lib/excel/build-sales-register', () => ({
  writeSalesRegisterWorkbook: vi.fn(async (_data, stream: NodeJS.WritableStream) => {
    stream.end();
  }),
}));

vi.mock('@/lib/db/client', () => ({
  db: {
    select: (fields?: unknown) => {
      const idx = dbSelectCalls.length;
      dbSelectCalls.push(fields);
      const rows =
        idx === 0
          ? [{ id: 'user-1', auth_user_id: 'auth-1', business_id: 'biz-1' }]
          : [
              {
                id: 'biz-1',
                legal_name: 'Biz Co',
                trade_name: null,
                gstin: '27ABCDE1234F1Z5',
                pan: 'ABCDE1234F',
                state_code: '27',
                invoice_number_format: null,
                subscription_plan: 'essentials',
                subscription_status: 'active',
                trial_ends_at: null,
                subscription_ends_at: null,
              },
            ];
      const p = Promise.resolve(rows);
      const chain: Record<string, unknown> = {
        from: () => chain,
        where: () => chain,
        limit: () => p,
        then: p.then.bind(p),
        catch: p.catch.bind(p),
        finally: p.finally.bind(p),
      };
      return chain;
    },
  },
}));

describe('SPA-H6: /api/reports/export deduplicates auth, DB & Redis checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbSelectCalls.length = 0;
    getRequestSessionMock.mockResolvedValue({
      data: { user: { id: 'auth-1' } },
    });
    enforceRateLimitMock.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
    buildGstr1Mock.mockResolvedValue({ summary: {} });
    buildItrMock.mockResolvedValue({});
    buildSalesRegisterMock.mockResolvedValue({});
  });

  it('runs 1 session check, 1 rate-limit check, 2 DB profile selects (user + business), and dispatches buildGstr1ExportData', async () => {
    const { GET } = await import('@/app/api/reports/export/route');
    const req = new NextRequest(
      'http://localhost/api/reports/export?startDate=2026-04-01&endDate=2026-04-30&label=Apr-2026&type=gstr1',
    );
    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(getRequestSessionMock).toHaveBeenCalledTimes(1);
    expect(enforceRateLimitMock).toHaveBeenCalledTimes(1);
    expect(enforceRateLimitMock).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'reports-export', policy: 'fail-closed' }),
    );
    expect(dbSelectCalls).toHaveLength(2);
    expect(buildGstr1Mock).toHaveBeenCalledTimes(1);
    expect(buildGstr1Mock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'biz-1', legal_name: 'Biz Co' }),
      { startDate: '2026-04-01', endDate: '2026-04-30', label: 'Apr-2026' },
    );
  });

  it('dispatches buildItrExportData and buildSalesRegisterExportData for their respective types', async () => {
    const { GET } = await import('@/app/api/reports/export/route');

    const resItr = await GET(
      new NextRequest(
        'http://localhost/api/reports/export?startDate=2026-04-01&endDate=2026-04-30&label=Apr-2026&type=itr_report',
      ),
    );
    expect(resItr.status).toBe(200);
    expect(buildItrMock).toHaveBeenCalledTimes(1);

    dbSelectCalls.length = 0;
    const resSales = await GET(
      new NextRequest(
        'http://localhost/api/reports/export?startDate=2026-04-01&endDate=2026-04-30&label=Apr-2026',
      ),
    );
    expect(resSales.status).toBe(200);
    expect(buildSalesRegisterMock).toHaveBeenCalledTimes(1);
  });
});
