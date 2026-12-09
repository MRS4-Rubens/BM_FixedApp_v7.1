import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbTransaction } from '@/lib/db/client';

const { lockFinalizedInvoiceMock, writeAuditMock } = vi.hoisted(() => ({
  lockFinalizedInvoiceMock: vi.fn(),
  writeAuditMock: vi.fn(),
}));

vi.mock('@/lib/db/transaction', () => ({ setLocalLockTimeout: vi.fn() }));
vi.mock('@/lib/invoices/document-locks', () => ({
  lockFinalizedInvoice: lockFinalizedInvoiceMock,
  lockPayment: vi.fn(),
}));
vi.mock('@/lib/audit/log', () => ({ writeAudit: writeAuditMock }));

describe('SPA-H9: single-read invoice balance, in-memory post-insert status, & single-query readSeatUsage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lockFinalizedInvoiceMock.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000010',
      business_id: '00000000-0000-4000-8000-000000000020',
      invoice_number: 'INV/26-27/001',
      invoice_date: '2026-04-01',
      grand_total_paise: 10000,
    });
  });

  it('recordPaymentInTransaction executes only 1 balance query (no double-read after insert)', async () => {
    const executeCalls: unknown[] = [];
    const updatePayloads: unknown[] = [];

    const tx = {
      execute: (q: unknown) => {
        executeCalls.push(q);
        return Promise.resolve({
          rows: [{ received: 4000, refunded: 0, credited: 0, first_credit_date: null }],
        });
      },
      insert: () => ({
        values: () => ({
          returning: () => Promise.resolve([{ id: 'pay-new' }]),
        }),
      }),
      update: () => ({
        set: (payload: unknown) => {
          updatePayloads.push(payload);
          return {
            where: () => ({
              returning: () => Promise.resolve([{ id: '00000000-0000-4000-8000-000000000010' }]),
            }),
          };
        },
      }),
    };

    const { recordPaymentInTransaction } = await import('@/lib/invoices/payment-tx');
    const result = await recordPaymentInTransaction(tx as unknown as DbTransaction, {
      businessId: '00000000-0000-4000-8000-000000000020',
      actorUserId: 'user-1',
      requestContext: { ip: '127.0.0.1', userAgent: 'vitest' },
      todayIst: '2026-04-10',
      input: {
        invoice_id: '00000000-0000-4000-8000-000000000010',
        kind: 'payment',
        amount: 60,
        payment_date: '2026-04-10',
        payment_method: 'upi',
      },
    });

    expect(executeCalls).toHaveLength(1);
    expect(result.payment_status).toBe('paid');
    expect(result.refund_due_paise).toBe(0);
    expect(updatePayloads).toEqual([{ payment_status: 'paid', refund_due_paise: 0 }]);
  });

  it('recordPaymentInTransaction validates refund date using firstCreditDate from the single balance query', async () => {
    const executeCalls: unknown[] = [];
    const tx = {
      execute: (q: unknown) => {
        executeCalls.push(q);
        return Promise.resolve({
          rows: [{ received: 10000, refunded: 0, credited: 4000, first_credit_date: '2026-04-08' }],
        });
      },
    };

    const { recordPaymentInTransaction } = await import('@/lib/invoices/payment-tx');
    await expect(
      recordPaymentInTransaction(tx as unknown as DbTransaction, {
        businessId: '00000000-0000-4000-8000-000000000020',
        actorUserId: 'user-1',
        requestContext: { ip: '127.0.0.1', userAgent: 'vitest' },
        todayIst: '2026-04-10',
        input: {
          invoice_id: '00000000-0000-4000-8000-000000000010',
          kind: 'refund',
          amount: 20,
          payment_date: '2026-04-05',
          payment_method: 'upi',
        },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_DATE' });

    expect(executeCalls).toHaveLength(1);
  });

  it('readSeatUsage executes 1 combined query instead of 2 sequential count queries', async () => {
    const executeCalls: unknown[] = [];
    const tx = {
      execute: (q: unknown) => {
        executeCalls.push(q);
        return Promise.resolve({ rows: [{ members: 3, open_invites: 2 }] });
      },
    };

    const { readSeatUsage } = await import('@/lib/team/team-db');
    const usage = await readSeatUsage(
      tx as unknown as DbTransaction,
      {
        id: '00000000-0000-4000-8000-000000000020',
        legal_name: 'Seller',
        trade_name: null,
        subscription_plan: 'essentials',
        subscription_status: 'active',
        trial_ends_at: null,
        subscription_activated_at: null,
        subscription_ends_at: null,
      },
      new Date(),
    );

    expect(executeCalls).toHaveLength(1);
    expect(usage.members).toBe(3);
    expect(usage.openInvites).toBe(2);
  });
});
