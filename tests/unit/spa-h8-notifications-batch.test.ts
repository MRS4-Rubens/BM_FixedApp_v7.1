import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { executeMock, selectQueue } = vi.hoisted(() => ({
  executeMock: vi.fn(),
  selectQueue: [] as unknown[][],
}));

vi.mock('@/lib/db/client', () => ({
  db: {
    execute: executeMock,
    select: () => {
      const rows = selectQueue.shift() ?? [];
      const p = Promise.resolve(rows);
      const chain: Record<string, unknown> = {
        from: () => chain,
        where: () => p,
        then: p.then.bind(p),
        catch: p.catch.bind(p),
        finally: p.finally.bind(p),
      };
      return chain;
    },
  },
}));

vi.mock('@/lib/env', () => ({
  getAppEnv: () => ({ NEXT_PUBLIC_APP_URL: 'https://app.example.test' }),
}));

function queueRecipients(count: number) {
  const claimedRows = Array.from({ length: count }, (_, idx) => ({
    id: `notif-${idx}`,
    business_id: 'biz-1',
    user_id: `user-${idx}`,
    category: 'money',
    title: `Title ${idx}`,
    body: `Body ${idx}`,
    link: '/invoices',
    urgent: false,
    email_attempts: 0,
    claimed_at: new Date().toISOString(),
  }));
  executeMock.mockResolvedValue({ rows: [{ id: 'notif-0' }] });
  executeMock.mockResolvedValueOnce({ rows: claimedRows });
  selectQueue.push(
    claimedRows.map((row, idx) => ({
      id: row.user_id,
      email: `user${idx}@example.test`,
      businessId: 'biz-1',
      prefs: null,
    })),
    [{ id: 'biz-1', trade: 'Test Biz', legal: 'Test Biz Pvt Ltd' }],
  );
}

describe('SPA-H8: bounded email dispatch concurrency & due_date partial index', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    selectQueue.length = 0;
  });

  it('dispatches notification emails with bounded concurrency (<= 5 in flight)', async () => {
    queueRecipients(12);

    let inFlight = 0;
    let maxInFlight = 0;
    const sendMock = vi.fn(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      return true as const;
    });

    const { deliverNotificationEmails } = await import('@/lib/notifications/deliver');
    const summary = await deliverNotificationEmails({ send: sendMock });

    expect(summary.claimed).toBe(12);
    expect(summary.sent).toBe(12);
    expect(summary.emails).toBe(12);
    expect(summary.failed).toBe(0);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);
  });

  it('waits for active sends and stops taking groups after a database failure', async () => {
    queueRecipients(6);
    const failure = new Error('fixture database failure');
    executeMock.mockResolvedValueOnce({ rows: [{ id: 'notif-0' }] });
    executeMock.mockRejectedValueOnce(failure);
    const sendGate = Promise.withResolvers<true>();
    const send = vi.fn(() => sendGate.promise);
    const { deliverNotificationEmails } = await import('@/lib/notifications/deliver');

    let settled = false;
    const outcome = deliverNotificationEmails({ send }).then(
      () => { settled = true; },
      (error: unknown) => { settled = true; return error; },
    );
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(send).toHaveBeenCalledTimes(4);
      expect(settled).toBe(false);
    } finally {
      sendGate.resolve(true);
    }

    expect(await outcome).toBe(failure);
    expect(send).toHaveBeenCalledTimes(4);
    expect(executeMock).toHaveBeenCalledTimes(10); // claim, 5 dispatch attempts, 4 completion writes
  });

  it('includes partial due_date index migration 0041_spa_h8_invoices_due_date_open_idx.sql', () => {
    const migrationPath = path.resolve(process.cwd(), 'drizzle/0041_spa_h8_invoices_due_date_open_idx.sql');
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sqlText = fs.readFileSync(migrationPath, 'utf-8');
    expect(sqlText).toContain('invoices_due_date_open_idx');
    expect(sqlText).toContain('due_date');
    expect(sqlText).toContain('"lifecycle_status" = \'finalized\'');
  });
});
