import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbTransaction } from '@/lib/db/client';

const {
  lockDraftInvoiceMock,
  lockBusinessRowMock,
  getOrCreateCurrentFinancialYearMock,
  getNextInvoiceNumberMock,
  assertInvoiceQuotaAvailableMock,
  writeAuditMock,
} = vi.hoisted(() => ({
  lockDraftInvoiceMock: vi.fn(),
  lockBusinessRowMock: vi.fn(),
  getOrCreateCurrentFinancialYearMock: vi.fn(),
  getNextInvoiceNumberMock: vi.fn(),
  assertInvoiceQuotaAvailableMock: vi.fn(),
  writeAuditMock: vi.fn(),
}));

vi.mock('@/lib/db/transaction', () => ({ setLocalLockTimeout: vi.fn() }));
vi.mock('@/lib/invoices/document-locks', () => ({ lockDraftInvoice: lockDraftInvoiceMock }));
vi.mock('@/lib/actions/_shared/business-lock', () => ({ lockBusinessRow: lockBusinessRowMock }));
vi.mock('@/lib/actions/_shared/ownership', () => ({ findOwnedCustomer: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/invoices/financial-year-rollover', () => ({
  getOrCreateCurrentFinancialYear: getOrCreateCurrentFinancialYearMock,
}));
vi.mock('@/lib/invoices/numbering', () => ({ getNextInvoiceNumber: getNextInvoiceNumberMock }));
vi.mock('@/lib/invoices/invoice-quota', () => ({ assertInvoiceQuotaAvailable: assertInvoiceQuotaAvailableMock }));
vi.mock('@/lib/audit/log', () => ({ writeAudit: writeAuditMock }));

function makeLineItem(id: string, overrides?: Partial<{
  taxable_value_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  line_total_paise: number;
}>) {
  return {
    id,
    invoice_id: '00000000-0000-4000-8000-000000000010',
    product_id: null,
    description: 'Consulting',
    hsn_sac_code: '998314',
    quantity: '1',
    unit_of_measurement: 'NOS',
    unit_price_paise: 10000,
    discount_paise: 0,
    taxable_value_paise: 10000,
    tax_rate_percentage: '18.00',
    cgst_paise: 900,
    sgst_paise: 900,
    igst_paise: 0,
    line_total_paise: 11800,
    sort_order: 0,
    ...overrides,
  };
}

function makeTxMock(lineItems: ReturnType<typeof makeLineItem>[]) {
  const updateCalls: unknown[] = [];
  const executeCalls: unknown[] = [];
  let selectIdx = 0;

  const tx = {
    select: () => {
      const idx = selectIdx++;
      const rows =
        idx === 0
          ? lineItems
          : [{ latest: null }];
      const p = Promise.resolve(rows);
      const chain: Record<string, unknown> = {
        from: () => chain,
        where: () => chain,
        orderBy: () => p,
        then: p.then.bind(p),
        catch: p.catch.bind(p),
        finally: p.finally.bind(p),
      };
      return chain;
    },
    update: (table: unknown) => {
      updateCalls.push(table);
      const resultPromise = Promise.resolve([
        { id: '00000000-0000-4000-8000-000000000010', invoice_number: 'INV/26-27/001' },
      ]);
      const chain: Record<string, unknown> = {
        set: () => chain,
        where: () => chain,
        returning: () => resultPromise,
        then: resultPromise.then.bind(resultPromise),
        catch: resultPromise.catch.bind(resultPromise),
        finally: resultPromise.finally.bind(resultPromise),
      };
      return chain;
    },
    execute: (query: unknown) => {
      executeCalls.push(query);
      return Promise.resolve({ rows: [] });
    },
  };

  return { tx: tx as unknown as DbTransaction, updateCalls, executeCalls };
}

describe('SPA-H4: finalizeDraftInvoiceInTransaction line item update batching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lockDraftInvoiceMock.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000010',
      business_id: '00000000-0000-4000-8000-000000000020',
      customer_id: null,
      place_of_supply_state_code: '27',
      gst_rate_type: 'exclusive',
      invoice_template: 'template_1',
      invoice_date: '2026-04-01',
      subtotal_paise: 30000,
      total_cgst_paise: 2700,
      total_sgst_paise: 2700,
      total_igst_paise: 0,
      total_tax_paise: 5400,
      grand_total_paise: 35400,
      billing_name_snapshot: 'Buyer',
      billing_gstin_snapshot: null,
      billing_address_snapshot: null,
    });
    lockBusinessRowMock.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000020',
      legal_name: 'Seller Co',
      trade_name: null,
      gstin: '27ABCDE1234F1Z5',
      state_code: '27',
      registration_type: 'regular',
      subscription_plan: 'essentials',
      subscription_status: 'active',
      trial_ends_at: null,
      subscription_ends_at: null,
      invoice_display_prefs: null,
      logo_storage_key: null,
      signature_storage_key: null,
      address_line1: 'Addr',
      address_line2: null,
      city: 'Mumbai',
      pincode: '400001',
      phone: null,
      email: null,
      bank_name: null,
      bank_account_number: null,
      bank_ifsc: null,
      invoice_terms: null,
      payment_upi_id: null,
      payment_upi_name: null,
    });
    getOrCreateCurrentFinancialYearMock.mockResolvedValue({ id: 'fy-1', label: '2026-27' });
    getNextInvoiceNumberMock.mockResolvedValue({ invoiceNumber: 'INV/26-27/001', absoluteSequence: 1 });
  });

  it('skips all invoice_line_items UPDATE queries when draft line items already match tax calculation', async () => {
    const items = [
      makeLineItem('00000000-0000-4000-8000-000000000101'),
      makeLineItem('00000000-0000-4000-8000-000000000102'),
      makeLineItem('00000000-0000-4000-8000-000000000103'),
    ];
    const { tx, updateCalls, executeCalls } = makeTxMock(items);
    const { finalizeDraftInvoiceInTransaction } = await import('@/lib/invoices/finalize-invoice-tx');

    const result = await finalizeDraftInvoiceInTransaction(tx, {
      invoiceId: '00000000-0000-4000-8000-000000000010',
      businessId: '00000000-0000-4000-8000-000000000020',
      actorUserId: '00000000-0000-4000-8000-000000000030',
      requestContext: { ip: '127.0.0.1', userAgent: 'vitest' },
    });

    expect(result.invoiceNumber).toBe('INV/26-27/001');
    // Only the final `tx.update(invoices)` should run — 0 updates on invoice_line_items!
    expect(updateCalls).toHaveLength(1);
    expect(executeCalls).toHaveLength(0);
  });

  it('batches multiple differing invoice_line_items into 1 single tx.execute UPDATE', async () => {
    const items = [
      makeLineItem('00000000-0000-4000-8000-000000000101', { cgst_paise: 899, line_total_paise: 11799 }),
      makeLineItem('00000000-0000-4000-8000-000000000102', { cgst_paise: 901, line_total_paise: 11801 }),
      makeLineItem('00000000-0000-4000-8000-000000000103'),
    ];
    const { tx, updateCalls, executeCalls } = makeTxMock(items);
    const { finalizeDraftInvoiceInTransaction } = await import('@/lib/invoices/finalize-invoice-tx');

    await finalizeDraftInvoiceInTransaction(tx, {
      invoiceId: '00000000-0000-4000-8000-000000000010',
      businessId: '00000000-0000-4000-8000-000000000020',
      actorUserId: '00000000-0000-4000-8000-000000000030',
      requestContext: { ip: '127.0.0.1', userAgent: 'vitest' },
    });

    expect(executeCalls).toHaveLength(1);
    // Only the final `tx.update(invoices)` should call `tx.update`
    expect(updateCalls).toHaveLength(1);
  });
});
