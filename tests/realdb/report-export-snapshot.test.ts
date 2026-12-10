import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { buildSalesRegisterExportData } from '@/lib/actions/reports/get-export-data';
import { buildItrExportData } from '@/lib/actions/reports/get-itr-data';
import { invoices, payments } from '@/lib/db/schema';
import { formatIstDateAsIso } from '@/lib/invoices/ist-date';
import {
  cleanupTestBusiness, closeTestDb, createTestBusiness, createTestDbClient,
  createTestDraftInvoice, getTestDatabaseUrl, validateTestDatabaseUrl, type TestDb,
} from './helpers/db';

const state = vi.hoisted(() => ({ db: undefined as TestDb | undefined }));
vi.mock('@/lib/db/client', () => ({ get db() { return state.db; } }));
vi.mock('@/lib/actions/_shared/create-action', () => ({ createAuthenticatedAction: vi.fn() }));

let db: TestDb;
let writerDb: TestDb;

beforeAll(() => {
  const url = validateTestDatabaseUrl(getTestDatabaseUrl());
  db = createTestDbClient(url);
  writerDb = createTestDbClient(url);
  state.db = db;
});

afterAll(async () => {
  await Promise.all([closeTestDb(db), closeTestDb(writerDb)]);
});

async function finalizeInvoice(invoiceId: string, date: Date, sellerName: string) {
  await writerDb.update(invoices).set({
    invoice_number: 'INV-SNAPSHOT-1',
    invoice_sequence: 1,
    lifecycle_status: 'finalized',
    finalized_at: date,
    seller_name_snapshot: sellerName,
    seller_address_snapshot: { line1: '1 Test Road', line2: '', city: 'Mumbai', pincode: '400001' },
    seller_state_code_snapshot: '27',
    seller_snapshot_source: 'captured_at_finalization',
  }).where(eq(invoices.id, invoiceId));
}

function commitAfterSnapshot(invoiceId: string, commit: () => Promise<void>) {
  const transaction = db.transaction.bind(db);
  // Pin the export snapshot before the writer acquires a second connection.
  // This fixes the order without sleeps or assumptions about scheduler timing.
  return vi.spyOn(db, 'transaction').mockImplementationOnce((read, config) =>
    transaction(async (tx) => {
      await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, invoiceId));
      await commit();
      return read(tx);
    }, config),
  );
}

it('keeps Sales Register rows, period totals and HSN together during invoice finalization', async () => {
  const fixture = await createTestBusiness(db);
  try {
    const date = new Date();
    const day = formatIstDateAsIso(date);
    const { invoiceId } = await createTestDraftInvoice(db, fixture.id, { invoiceDate: date });
    const business = { id: fixture.id, legal_name: fixture.legalName, gstin: fixture.gstin };
    const range = { startDate: day, endDate: day, label: 'Snapshot test' };

    const snapshot = commitAfterSnapshot(invoiceId, () => finalizeInvoice(invoiceId, date, fixture.legalName));

    const during = await buildSalesRegisterExportData(business, range);
    expect(snapshot).toHaveBeenCalledOnce();
    snapshot.mockRestore();
    expect(during.invoices).toHaveLength(0);
    expect(during.periodTotals.totalTaxableValuePaise).toBe(0);
    expect(during.hsnSummary).toHaveLength(0);

    const after = await buildSalesRegisterExportData(business, range);
    expect(after.invoices).toMatchObject([{ invoice_number: 'INV-SNAPSHOT-1', subtotal_paise: 10_000 }]);
    expect(after.periodTotals.totalTaxableValuePaise).toBe(10_000);
    expect(after.hsnSummary).toMatchObject([{ taxable_value_paise: 10_000 }]);
  } finally {
    await cleanupTestBusiness(db, fixture.id);
  }
});

it('keeps ITR invoice status, rate totals and receipts together during a payment', async () => {
  const fixture = await createTestBusiness(db);
  try {
    const date = new Date();
    const day = formatIstDateAsIso(date);
    const { invoiceId } = await createTestDraftInvoice(db, fixture.id, { invoiceDate: date });
    const business = { id: fixture.id, legal_name: fixture.legalName, gstin: fixture.gstin, trade_name: null, pan: null };
    const range = { startDate: day, endDate: day, label: 'Snapshot test' };
    await finalizeInvoice(invoiceId, date, fixture.legalName);

    const snapshot = commitAfterSnapshot(invoiceId, async () => {
      await writerDb.transaction(async (writer) => {
        await writer.insert(payments).values({
          business_id: fixture.id,
          invoice_id: invoiceId,
          amount_paise: 11_800,
          kind: 'payment',
          payment_date: day,
          payment_method: 'upi',
        });
        await writer.update(invoices).set({ payment_status: 'paid' }).where(eq(invoices.id, invoiceId));
      });
    });

    const during = await buildItrExportData(business, range);
    expect(snapshot).toHaveBeenCalledOnce();
    snapshot.mockRestore();
    expect(during.invoices).toMatchObject([{ payment_status: 'unpaid', rates: { 18: 10_000 } }]);
    expect(during.rateTotals[18]).toBe(10_000);
    expect(during.turnover44Ad).toMatchObject({ digitalReceiptsPaise: 0, unpaidReceivablesPaise: 11_800 });

    const after = await buildItrExportData(business, range);
    expect(after.invoices).toMatchObject([{ payment_status: 'paid', rates: { 18: 10_000 } }]);
    expect(after.rateTotals[18]).toBe(10_000);
    expect(after.turnover44Ad).toMatchObject({ digitalReceiptsPaise: 11_800, unpaidReceivablesPaise: 0 });
  } finally {
    await cleanupTestBusiness(db, fixture.id);
  }
});
