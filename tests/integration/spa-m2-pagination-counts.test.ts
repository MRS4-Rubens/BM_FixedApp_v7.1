import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/lib/db/schema';

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  businessId: '',
  userId: 'a0000000-0000-4000-8000-000000000002',
}));

vi.mock('@/lib/db/client', () => ({
  get db() {
    return state.db;
  },
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentAppUser: async () => ({
    id: state.userId,
    business_id: state.businessId,
    role: 'owner',
  }),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/lib/actions/_shared/logger', () => ({ logError: () => undefined }));

import { listCreditNotes } from '@/lib/actions/credit-notes/list-credit-notes';
import { listInvoices } from '@/lib/actions/invoices/list-invoices';

const DRIZZLE_DIR = join(process.cwd(), 'drizzle');

async function applyMigrations(pg: PGlite): Promise<void> {
  const raw = JSON.parse(readFileSync(join(DRIZZLE_DIR, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>;
  };
  for (const entry of raw.entries) {
    const statements = readFileSync(join(DRIZZLE_DIR, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const statement of statements) {
      await pg.exec(statement);
    }
  }
}

describe('SPA-M2: pagination count optimization & equivalence (PGlite)', () => {
  let pg: PGlite;
  let biz1: string;
  let biz2: string;

  beforeAll(async () => {
    pg = new PGlite();
    await applyMigrations(pg);
    state.db = drizzle(pg, { schema });

    biz1 = randomUUID();
    biz2 = randomUUID();
    const fy1 = randomUUID();
    const fy2 = randomUUID();
    const cust1 = randomUUID();
    const cust2 = randomUUID();

    await pg.query(
      `INSERT INTO businesses (id, legal_name, gstin, address_line1, city, state_code, pincode)
       VALUES ($1, 'Alpha Traders', '27AAAAA1111A1Z5', '10 MG Road', 'Mumbai', '27', '400001'),
              ($2, 'Beta Goods', '29BBBBB2222B1Z6', '20 Brigade Rd', 'Bengaluru', '29', '560001')`,
      [biz1, biz2],
    );

    await pg.query(
      `INSERT INTO financial_years (id, business_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-27', '2026-04-01', '2027-03-31', true),
              ($3, $4, '2026-27', '2026-04-01', '2027-03-31', true)`,
      [fy1, biz1, fy2, biz2],
    );

    await pg.query(
      `INSERT INTO customers (id, business_id, name, state_code)
       VALUES ($1, $2, 'Acme Corp', '27'),
              ($3, $4, 'Beta Client', '29')`,
      [cust1, biz1, cust2, biz2],
    );

    const invIdsBiz1: string[] = [];
    for (let i = 0; i < 6; i++) {
      const iid = randomUUID();
      invIdsBiz1.push(iid);
      const isNov = i < 2;
      const invDate = isNov ? '2026-11-15' : '2026-12-05';
      const payStatus = i === 0 ? 'paid' : 'unpaid';
      const ts = new Date(Date.UTC(2026, 11, 1, 10, i, 0)).toISOString();
      await pg.query(
        `INSERT INTO invoices (
           id, business_id, customer_id, financial_year_id, invoice_sequence, invoice_number,
           lifecycle_status, payment_status, invoice_date, billing_name_snapshot,
           subtotal_paise, total_tax_paise, grand_total_paise, finalized_at,
           seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
           seller_snapshot_source, seller_gstin_snapshot, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           'finalized', $7, $8, $9,
           10000, 1800, 11800, now(),
           'Alpha Traders', '{"line1":"10 MG Road"}'::jsonb, '27',
           'captured_at_finalization', '27AAAAA1111A1Z5', $10
         )`,
        [
          iid,
          biz1,
          cust1,
          fy1,
          i + 1,
          `INV-2627-${String(i + 1).padStart(4, '0')}`,
          payStatus,
          invDate,
          i === 5 ? 'Special Snapshot Buyer' : 'Acme Corp',
          ts,
        ],
      );
    }

    // One draft invoice in biz1 (null invoice_date)
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, customer_id, financial_year_id, invoice_number,
         lifecycle_status, subtotal_paise, total_tax_paise, grand_total_paise, created_at
       ) VALUES ($1, $2, $3, $4, 'DRAFT-001', 'draft', 5000, 900, 5900, $5)`,
      [randomUUID(), biz1, cust1, fy1, new Date(Date.UTC(2026, 11, 2, 10, 0, 0)).toISOString()],
    );

    // Biz2 invoice & credit note (must stay isolated from biz1)
    const invBiz2 = randomUUID();
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, customer_id, financial_year_id, invoice_sequence, invoice_number,
         lifecycle_status, invoice_date, billing_name_snapshot,
         subtotal_paise, total_tax_paise, grand_total_paise, finalized_at,
         seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
         seller_snapshot_source, seller_gstin_snapshot
       ) VALUES (
         $1, $2, $3, $4, 1, 'INV-2627-0001',
         'finalized', '2026-12-05', 'Beta Client',
         10000, 1800, 11800, now(),
         'Beta Goods', '{"line1":"20 Brigade Rd"}'::jsonb, '29',
         'captured_at_finalization', '29BBBBB2222B1Z6'
       )`,
      [invBiz2, biz2, cust2, fy2],
    );

    // 5 credit notes for biz1 (2 in Nov 2026, 3 in Dec 2026)
    for (let i = 0; i < 5; i++) {
      const issueDate = i < 2 ? '2026-11-20' : '2026-12-06';
      const ts = new Date(Date.UTC(2026, 11, 3, 10, i, 0)).toISOString();
      await pg.query(
        `INSERT INTO credit_notes (
           id, business_id, original_invoice_id, financial_year_id, credit_note_sequence,
           credit_note_number, reason, lifecycle_status, issue_date,
           subtotal_paise, total_tax_paise, grand_total_paise,
           seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
           seller_snapshot_source, seller_gstin_snapshot, finalized_at, created_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, 'finalized', $8,
           1000, 180, 1180,
           'Alpha Traders', '{"line1":"10 MG Road"}'::jsonb, '27',
           'captured_at_finalization', '27AAAAA1111A1Z5', now(), $9
         )`,
        [
          randomUUID(),
          biz1,
          invIdsBiz1[i],
          fy1,
          i + 1,
          `CN-2627-${String(i + 1).padStart(4, '0')}`,
          i === 4 ? 'Rate difference' : 'Damaged goods',
          issueDate,
          ts,
        ],
      );
    }

    // 1 credit note for biz2
    await pg.query(
      `INSERT INTO credit_notes (
         id, business_id, original_invoice_id, financial_year_id, credit_note_sequence,
         credit_note_number, reason, lifecycle_status, issue_date,
         subtotal_paise, total_tax_paise, grand_total_paise,
         seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
         seller_snapshot_source, seller_gstin_snapshot, finalized_at
       ) VALUES (
         $1, $2, $3, $4, 1,
         'CN-2627-0001', 'Damaged goods', 'finalized', '2026-12-06',
         1000, 180, 1180,
         'Beta Goods', '{"line1":"20 Brigade Rd"}'::jsonb, '29',
         'captured_at_finalization', '29BBBBB2222B1Z6', now()
       )`,
      [randomUUID(), biz2, invBiz2, fy2],
    );

    await pg.query('ANALYZE');
  });

  afterAll(async () => {
    await pg.close();
  });

  it('verifies credit_notes.original_invoice_id is NOT NULL and composite FK is validated', async () => {
    const fk = await pg.query<{ conname: string; convalidated: boolean }>(`
      SELECT conname, convalidated
      FROM pg_constraint
      WHERE conrelid = 'public.credit_notes'::regclass
        AND conname = 'credit_notes_invoice_same_biz'
    `);
    expect(fk.rows).toEqual([{ conname: 'credit_notes_invoice_same_biz', convalidated: true }]);

    const col = await pg.query<{ attnotnull: boolean }>(`
      SELECT attnotnull
      FROM pg_attribute
      WHERE attrelid = 'public.credit_notes'::regclass
        AND attname = 'original_invoice_id'
    `);
    expect(col.rows).toEqual([{ attnotnull: true }]);
  });

  it('returns identical credit-note counts and rows for omitted, empty, and whitespace-only search', async () => {
    state.businessId = biz1;

    const oldJoinedCount = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM credit_notes
       INNER JOIN invoices ON credit_notes.original_invoice_id = invoices.id
       WHERE credit_notes.business_id = $1
         AND credit_notes.issue_date >= '2026-12-01'
         AND credit_notes.issue_date <= '2026-12-31'`,
      [biz1],
    );

    const omitted = await listCreditNotes({ month: 12, year: 2026, limit: 2 });
    const empty = await listCreditNotes({ month: 12, year: 2026, q: '', limit: 2 });
    const whitespace = await listCreditNotes({ month: 12, year: 2026, q: '   \t  ', limit: 2 });

    expect(omitted.success).toBe(true);
    expect(empty.success).toBe(true);
    expect(whitespace.success).toBe(true);
    if (!omitted.success || !empty.success || !whitespace.success) return;

    expect(omitted.data.totalCount).toBe(oldJoinedCount.rows[0].count);
    expect(omitted.data.totalCount).toBe(3);
    expect(empty.data).toEqual(omitted.data);
    expect(whitespace.data).toEqual(omitted.data);
  });

  it('preserves credit-note search (including invoice fields), period filters, and cursor pagination', async () => {
    state.businessId = biz1;

    const searchReason = await listCreditNotes({ month: 12, year: 2026, q: 'Rate difference' });
    expect(searchReason.success).toBe(true);
    if (searchReason.success) {
      expect(searchReason.data.totalCount).toBe(1);
      expect(searchReason.data.items[0]?.credit_note_number).toBe('CN-2627-0005');
    }

    const searchOrigInv = await listCreditNotes({ month: 11, year: 2026, q: 'INV-2627-0002' });
    expect(searchOrigInv.success).toBe(true);
    if (searchOrigInv.success) {
      expect(searchOrigInv.data.totalCount).toBe(1);
      expect(searchOrigInv.data.items[0]?.original_invoice_number).toBe('INV-2627-0002');
    }

    const novOnly = await listCreditNotes({ month: 11, year: 2026 });
    expect(novOnly.success).toBe(true);
    if (novOnly.success) {
      expect(novOnly.data.totalCount).toBe(2);
    }

    // Cursor forward + backward pagination across Dec 2026 (3 credit notes)
    const p1 = await listCreditNotes({ month: 12, year: 2026, limit: 2 });
    expect(p1.success).toBe(true);
    if (!p1.success) return;
    expect(p1.data.items.map((x) => x.credit_note_number)).toEqual(['CN-2627-0005', 'CN-2627-0004']);
    expect(p1.data.pageInfo.hasNextPage).toBe(true);

    const p2 = await listCreditNotes({ month: 12, year: 2026, limit: 2, after: p1.data.pageInfo.endCursor ?? undefined });
    expect(p2.success).toBe(true);
    if (!p2.success) return;
    expect(p2.data.items.map((x) => x.credit_note_number)).toEqual(['CN-2627-0003']);
    expect(p2.data.totalCount).toBe(3);

    const backToP1 = await listCreditNotes({ month: 12, year: 2026, limit: 2, before: p2.data.pageInfo.startCursor ?? undefined });
    expect(backToP1.success).toBe(true);
    if (backToP1.success) {
      expect(backToP1.data.items.map((x) => x.credit_note_number)).toEqual(['CN-2627-0005', 'CN-2627-0004']);
    }
  });

  it('maintains strict business isolation and invoice filter/search totals across two businesses', async ({ onTestFinished }) => {
    // Undated drafts appear only in the current month. Keep the fixture's December period current.
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    onTestFinished(() => { vi.useRealTimers(); });

    state.businessId = biz1;
    const biz1Inv = await listInvoices({ month: 12, year: 2026, status: 'all' });
    const biz1Paid = await listInvoices({ month: 11, year: 2026, status: 'paid' });
    const biz1Search = await listInvoices({ month: 12, year: 2026, q: 'Special Snapshot' });

    expect(biz1Inv.success).toBe(true);
    expect(biz1Paid.success).toBe(true);
    expect(biz1Search.success).toBe(true);
    if (biz1Inv.success) expect(biz1Inv.data.totalCount).toBe(5); // 4 Dec finalized + 1 undated draft
    if (biz1Paid.success) expect(biz1Paid.data.totalCount).toBe(1);
    if (biz1Search.success) expect(biz1Search.data.totalCount).toBe(1);

    state.businessId = biz2;
    const biz2Cn = await listCreditNotes({ month: 12, year: 2026, q: '   ' });
    const biz2Inv = await listInvoices({ month: 12, year: 2026 });

    expect(biz2Cn.success).toBe(true);
    expect(biz2Inv.success).toBe(true);
    if (biz2Cn.success) {
      expect(biz2Cn.data.totalCount).toBe(1);
      expect(biz2Cn.data.items[0]?.billing_name_snapshot).toBe('Beta Client');
    }
    if (biz2Inv.success) {
      expect(biz2Inv.data.totalCount).toBe(1);
      expect(biz2Inv.data.items[0]?.customer_name).toBe('Beta Client');
    }
  });

  it('EXPLAIN (ANALYZE, BUFFERS) confirms credit-note count eliminates Hash Join / invoices scan', async () => {
    const withJoin = await pg.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT count(*)::int
       FROM credit_notes
       INNER JOIN invoices ON credit_notes.original_invoice_id = invoices.id
       WHERE credit_notes.business_id = $1`,
      [biz1],
    );
    const withoutJoin = await pg.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT count(*)::int
       FROM credit_notes
       WHERE credit_notes.business_id = $1`,
      [biz1],
    );

    const joinedPlan = withJoin.rows.map((r) => r['QUERY PLAN']).join('\n');
    const directPlan = withoutJoin.rows.map((r) => r['QUERY PLAN']).join('\n');

    expect(joinedPlan).toMatch(/Join/);
    expect(joinedPlan).toMatch(/invoices/);
    expect(directPlan).not.toMatch(/Join/);
    expect(directPlan).not.toMatch(/invoices/);
  });
});
