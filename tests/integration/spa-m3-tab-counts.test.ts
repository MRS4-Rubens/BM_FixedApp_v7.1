import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/lib/db/schema';

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  businessId: '',
  userId: 'a0000000-0000-4000-8000-000000000003',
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

import { getInvoicesTabCount, listInvoices } from '@/lib/actions/invoices/list-invoices';
import { getCreditNotesTabCount, listCreditNotes } from '@/lib/actions/credit-notes/list-credit-notes';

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

describe('SPA-M3: lightweight inactive-tab count parity (PGlite)', () => {
  let pg: PGlite;
  let biz1: string;
  let biz2: string;
  const statements: string[] = [];

  beforeAll(async () => {
    pg = new PGlite();
    await applyMigrations(pg);
    state.db = drizzle(pg, { schema, logger: { logQuery: (query) => statements.push(query) } });

    biz1 = randomUUID();
    biz2 = randomUUID();
    const fy1 = randomUUID();
    const fy2 = randomUUID();

    await pg.query(
      `INSERT INTO businesses (id, legal_name, gstin, address_line1, city, state_code, pincode)
       VALUES ($1, 'Alpha Co', '27AAAAA1111A1Z5', '10 Main', 'Mumbai', '27', '400001'),
              ($2, 'Beta Co', '29BBBBB2222B1Z6', '20 Side', 'Bengaluru', '29', '560001')`,
      [biz1, biz2],
    );
    await pg.query(
      `INSERT INTO financial_years (id, business_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-27', '2026-04-01', '2027-03-31', true),
              ($3, $4, '2026-27', '2026-04-01', '2027-03-31', true)`,
      [fy1, biz1, fy2, biz2],
    );

    const invIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const iid = randomUUID();
      invIds.push(iid);
      const dateStr = i < 2 ? '2026-11-12' : '2026-12-08';
      await pg.query(
        `INSERT INTO invoices (
           id, business_id, financial_year_id, invoice_sequence, invoice_number,
           lifecycle_status, invoice_date, billing_name_snapshot,
           subtotal_paise, total_tax_paise, grand_total_paise, finalized_at,
           seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
           seller_snapshot_source, seller_gstin_snapshot
         ) VALUES (
           $1, $2, $3, $4, $5, 'finalized', $6, 'Buyer',
           10000, 1800, 11800, now(),
           'Alpha Co', '{"line1":"10 Main"}'::jsonb, '27', 'captured_at_finalization', '27AAAAA1111A1Z5'
         )`,
        [iid, biz1, fy1, i + 1, `INV-2627-${i + 1}`, dateStr],
      );
    }
    // Undated draft in biz1 (included only in current month Dec 2026)
    await pg.query(
      `INSERT INTO invoices (id, business_id, financial_year_id, invoice_number, lifecycle_status, subtotal_paise, total_tax_paise, grand_total_paise)
       VALUES ($1, $2, $3, 'DRAFT-1', 'draft', 1000, 180, 1180)`,
      [randomUUID(), biz1, fy1],
    );

    // 3 credit notes in biz1 (1 in Nov, 2 in Dec)
    for (let i = 0; i < 3; i++) {
      await pg.query(
        `INSERT INTO credit_notes (
           id, business_id, original_invoice_id, financial_year_id, credit_note_sequence,
           credit_note_number, reason, lifecycle_status, issue_date,
           subtotal_paise, total_tax_paise, grand_total_paise,
           seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
           seller_snapshot_source, seller_gstin_snapshot, finalized_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, 'Return', 'finalized', $7,
           500, 90, 590, 'Alpha Co', '{"line1":"10 Main"}'::jsonb, '27', 'captured_at_finalization', '27AAAAA1111A1Z5', now()
         )`,
        [randomUUID(), biz1, invIds[i], fy1, i + 1, `CN-2627-${i + 1}`, i === 0 ? '2026-11-15' : '2026-12-09'],
      );
    }

    // Biz2 invoice (must stay isolated)
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, financial_year_id, invoice_sequence, invoice_number,
         lifecycle_status, invoice_date, billing_name_snapshot,
         subtotal_paise, total_tax_paise, grand_total_paise, finalized_at,
         seller_name_snapshot, seller_address_snapshot, seller_state_code_snapshot,
         seller_snapshot_source, seller_gstin_snapshot
       ) VALUES (
         $1, $2, $3, 1, 'INV-2627-1', 'finalized', '2026-12-08', 'Other',
         10000, 1800, 11800, now(),
         'Beta Co', '{"line1":"20 Side"}'::jsonb, '29', 'captured_at_finalization', '29BBBBB2222B1Z6'
       )`,
      [randomUUID(), biz2, fy2],
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await pg.close();
  });

  it('matches listInvoices and listCreditNotes totalCount across current month, past month, and tenants', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'));

    state.businessId = biz1;
    const [decInvList, decInvCnt, novInvList, novInvCnt] = await Promise.all([
      listInvoices({ month: 12, year: 2026 }),
      getInvoicesTabCount({ month: 12, year: 2026 }),
      listInvoices({ month: 11, year: 2026 }),
      getInvoicesTabCount({ month: 11, year: 2026 }),
    ]);

    expect(decInvList.success && decInvCnt.success).toBe(true);
    expect(novInvList.success && novInvCnt.success).toBe(true);
    if (decInvList.success && decInvCnt.success) {
      expect(decInvCnt.data).toBe(decInvList.data.totalCount);
      expect(decInvCnt.data).toBe(3); // 2 Dec finalized + 1 undated draft
    }
    if (novInvList.success && novInvCnt.success) {
      expect(novInvCnt.data).toBe(novInvList.data.totalCount);
      expect(novInvCnt.data).toBe(2);
    }

    const [decCnList, decCnCnt, novCnList, novCnCnt] = await Promise.all([
      listCreditNotes({ month: 12, year: 2026 }),
      getCreditNotesTabCount({ month: 12, year: 2026 }),
      listCreditNotes({ month: 11, year: 2026 }),
      getCreditNotesTabCount({ month: 11, year: 2026 }),
    ]);

    expect(decCnList.success && decCnCnt.success).toBe(true);
    expect(novCnList.success && novCnCnt.success).toBe(true);
    if (decCnList.success && decCnCnt.success) {
      expect(decCnCnt.data).toBe(decCnList.data.totalCount);
      expect(decCnCnt.data).toBe(2);
    }
    if (novCnList.success && novCnCnt.success) {
      expect(novCnCnt.data).toBe(novCnList.data.totalCount);
      expect(novCnCnt.data).toBe(1);
    }

    state.businessId = biz2;
    const [b2InvCnt, b2CnCnt] = await Promise.all([
      getInvoicesTabCount({ month: 12, year: 2026 }),
      getCreditNotesTabCount({ month: 12, year: 2026 }),
    ]);
    expect(b2InvCnt.success && b2InvCnt.data).toBe(1);
    expect(b2CnCnt.success && b2CnCnt.data).toBe(0);
  });

  it('replaces the inactive page read and total with one count for either tab', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'));
    state.businessId = biz1;
    const period = { month: 12, year: 2026 };
    for (const [readPage, countTab] of [
      [listInvoices, getInvoicesTabCount],
      [listCreditNotes, getCreditNotesTabCount],
    ] as const) {
      statements.length = 0;
      const page = await readPage({ ...period, limit: 10 });
      expect(statements).toHaveLength(2);

      statements.length = 0;
      const count = await countTab(period);
      expect(statements).toHaveLength(1);
      expect(statements[0]).toContain('count(*)');
      expect(page.success && count.success && count.data === page.data.totalCount).toBe(true);
    }
  });
});
