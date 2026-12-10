import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ActionResult } from '@/lib/actions/_shared/types';
import * as schema from '@/lib/db/schema';

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  businessId: '',
  revalidatedPaths: [] as string[],
}));

vi.mock('@/lib/db/client', () => ({
  get db() {
    return state.db;
  },
}));
vi.mock('@/lib/auth/session', () => ({
  getCurrentAppUser: async () => ({
    id: '00000000-0000-0000-0000-000000000001',
    business_id: state.businessId,
    role: 'owner' as const,
  }),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({
  revalidatePath: (path: string) => {
    state.revalidatedPaths.push(path);
  },
}));
vi.mock('@/lib/rate-limit/upstash', () => ({
  sensitiveActionLimiter: {},
  checkRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@/lib/actions/_shared/logger', () => ({ logError: () => undefined }));

import { deleteCreditNoteDraft } from '@/lib/actions/credit-notes/delete-credit-note-draft';
import { finalizeCreditNote } from '@/lib/actions/credit-notes/finalize-credit-note';
import { getCreditNoteFormData } from '@/lib/actions/credit-notes/get-credit-note-form-data';
import { saveCreditNoteDraft } from '@/lib/actions/credit-notes/save-credit-note-draft';
import { formatIstDateAsIso } from '@/lib/invoices/ist-date';

const DRIZZLE_DIR = join(process.cwd(), 'drizzle');

function readJournalTags(): string[] {
  const raw = JSON.parse(readFileSync(join(DRIZZLE_DIR, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>;
  };
  return raw.entries.map((e) => e.tag);
}

async function applyAllMigrations(pg: PGlite): Promise<void> {
  for (const tag of readJournalTags()) {
    const statements = readFileSync(join(DRIZZLE_DIR, `${tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const statement of statements) {
      await pg.exec(statement);
    }
  }
}

async function insertOne(pg: PGlite, sqlText: string, params: unknown[] = []): Promise<string> {
  const result = await pg.query<{ id: string }>(sqlText, params);
  const row = result.rows[0];
  if (!row) {
    throw new Error(`no row returned for: ${sqlText}`);
  }
  return row.id;
}

function expectSuccess<T>(result: ActionResult<T>): T {
  if (!result.success) {
    throw new Error(`expected success but got ${result.error.code}: ${result.error.message}`);
  }
  return result.data;
}

function expectFailure<T>(result: ActionResult<T>, code: string): void {
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(result.error.code).toBe(code);
  }
}

describe('DEF-02: Draft credit note editing, clamping, and tenant isolation (PGlite)', () => {
  let pg: PGlite;
  let biz1: string;
  let biz2: string;
  let fy1: string;
  let fy2: string;
  let cust1: string;
  let cust2: string;
  let inv1Id: string;
  let invOtherId: string;
  let invBiz2Id: string;
  let line1Id: string;
  let line2Id: string;
  let lineOtherId: string;
  let lineBiz2Id: string;
  let todayIst: string;

  beforeAll(async () => {
    pg = new PGlite();
    await applyAllMigrations(pg);
    state.db = drizzle(pg, { schema });
    todayIst = formatIstDateAsIso(new Date());

    biz1 = await insertOne(
      pg,
      `INSERT INTO businesses (legal_name, gstin, address_line1, city, state_code, pincode)
       VALUES ('Alpha Traders', '29ABCDE1234F1Z5', '1 Main St', 'Bengaluru', '29', '560001') RETURNING id`,
    );
    biz2 = await insertOne(
      pg,
      `INSERT INTO businesses (legal_name, gstin, address_line1, city, state_code, pincode)
       VALUES ('Beta Traders', '27FGHIJ5678K1Z9', '2 Side St', 'Mumbai', '27', '400001') RETURNING id`,
    );
    state.businessId = biz1;

    await pg.query(
      `INSERT INTO users (id, auth_user_id, business_id, email, display_name, role)
       VALUES ('00000000-0000-0000-0000-000000000001', 'auth_def02', $1, 'owner@alpha.test', 'Owner', 'owner')`,
      [biz1],
    );

    fy1 = await insertOne(
      pg,
      `INSERT INTO financial_years (business_id, label, start_date, end_date, is_current)
       VALUES ($1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id`,
      [biz1],
    );
    fy2 = await insertOne(
      pg,
      `INSERT INTO financial_years (business_id, label, start_date, end_date, is_current)
       VALUES ($1, '2026-27', '2026-04-01', '2027-03-31', true) RETURNING id`,
      [biz2],
    );

    cust1 = await insertOne(
      pg,
      `INSERT INTO customers (business_id, name, email, state_code)
       VALUES ($1, 'Customer One', 'c1@example.com', '29') RETURNING id`,
      [biz1],
    );
    cust2 = await insertOne(
      pg,
      `INSERT INTO customers (business_id, name, email, state_code)
       VALUES ($1, 'Customer Two', 'c2@example.com', '27') RETURNING id`,
      [biz2],
    );

    inv1Id = await insertOne(
      pg,
      `INSERT INTO invoices (business_id, financial_year_id, invoice_number, customer_id, lifecycle_status,
         place_of_supply_state_code, subtotal_paise, total_tax_paise, grand_total_paise, invoice_date, due_date,
         seller_name_snapshot, seller_address_snapshot, seller_gstin_snapshot, seller_state_code_snapshot, seller_snapshot_source, billing_name_snapshot)
       VALUES ($1, $2, 'INV-2026-0001', $3, 'draft', '29', 50000, 0, 50000, $4, $4,
         'Alpha Traders', '{"line1":"1 Main St","city":"Bengaluru","state_code":"29","pincode":"560001"}', '29ABCDE1234F1Z5', '29', 'captured_at_finalization', 'Customer One') RETURNING id`,
      [biz1, fy1, cust1, todayIst],
    );
    line1Id = await insertOne(
      pg,
      `INSERT INTO invoice_line_items (invoice_id, description, hsn_sac_code, quantity, unit_of_measurement, unit_price_paise,
         taxable_value_paise, tax_rate_percentage, line_total_paise)
       VALUES ($1, 'Item A', '8471', 5.000, 'NOS', 6000, 30000, '0.00', 30000) RETURNING id`,
      [inv1Id],
    );
    line2Id = await insertOne(
      pg,
      `INSERT INTO invoice_line_items (invoice_id, description, hsn_sac_code, quantity, unit_of_measurement, unit_price_paise,
         taxable_value_paise, tax_rate_percentage, line_total_paise)
       VALUES ($1, 'Item B', '8472', 2.000, 'NOS', 10000, 20000, '0.00', 20000) RETURNING id`,
      [inv1Id],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 1, finalized_at = now() WHERE id = $1`,
      [inv1Id],
    );

    invOtherId = await insertOne(
      pg,
      `INSERT INTO invoices (business_id, financial_year_id, invoice_number, customer_id, lifecycle_status,
         place_of_supply_state_code, subtotal_paise, total_tax_paise, grand_total_paise, invoice_date, due_date,
         seller_name_snapshot, seller_address_snapshot, seller_gstin_snapshot, seller_state_code_snapshot, seller_snapshot_source, billing_name_snapshot)
       VALUES ($1, $2, 'INV-2026-0002', $3, 'draft', '29', 10000, 0, 10000, $4, $4,
         'Alpha Traders', '{"line1":"1 Main St","city":"Bengaluru","state_code":"29","pincode":"560001"}', '29ABCDE1234F1Z5', '29', 'captured_at_finalization', 'Customer One') RETURNING id`,
      [biz1, fy1, cust1, todayIst],
    );
    lineOtherId = await insertOne(
      pg,
      `INSERT INTO invoice_line_items (invoice_id, description, hsn_sac_code, quantity, unit_of_measurement, unit_price_paise,
         taxable_value_paise, tax_rate_percentage, line_total_paise)
       VALUES ($1, 'Other Item', '8473', 1.000, 'NOS', 10000, 10000, '0.00', 10000) RETURNING id`,
      [invOtherId],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 2, finalized_at = now() WHERE id = $1`,
      [invOtherId],
    );

    invBiz2Id = await insertOne(
      pg,
      `INSERT INTO invoices (business_id, financial_year_id, invoice_number, customer_id, lifecycle_status,
         place_of_supply_state_code, subtotal_paise, total_tax_paise, grand_total_paise, invoice_date, due_date,
         seller_name_snapshot, seller_address_snapshot, seller_gstin_snapshot, seller_state_code_snapshot, seller_snapshot_source, billing_name_snapshot)
       VALUES ($1, $2, 'INV-2026-9001', $3, 'draft', '27', 10000, 0, 10000, $4, $4,
         'Beta Traders', '{"line1":"2 Side St","city":"Mumbai","state_code":"27","pincode":"400001"}', '27FGHIJ5678K1Z9', '27', 'captured_at_finalization', 'Customer Two') RETURNING id`,
      [biz2, fy2, cust2, todayIst],
    );
    lineBiz2Id = await insertOne(
      pg,
      `INSERT INTO invoice_line_items (invoice_id, description, hsn_sac_code, quantity, unit_of_measurement, unit_price_paise,
         taxable_value_paise, tax_rate_percentage, line_total_paise)
       VALUES ($1, 'Beta Item', '8474', 2.000, 'NOS', 5000, 10000, '0.00', 10000) RETURNING id`,
      [invBiz2Id],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 1, finalized_at = now() WHERE id = $1`,
      [invBiz2Id],
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  it('loads draft initialReason and initialLines without double-counting the draft itself, and updates the same draft', async () => {
    state.businessId = biz1;
    state.revalidatedPaths = [];

    const created = expectSuccess(
      await saveCreditNoteDraft({
        original_invoice_id: inv1Id,
        reason: '01-sales-return',
        issue_date: todayIst,
        line_items: [{ original_line_item_id: line1Id, quantity: 3 }],
      }),
    );

    expect(state.revalidatedPaths).toContain('/credit-notes');
    expect(state.revalidatedPaths).toContain(`/credit-notes/${created.id}`);

    const formData = expectSuccess(
      await getCreditNoteFormData({
        invoiceId: inv1Id,
        creditNoteId: created.id,
      }),
    );

    expect(formData.initialReason).toBe('01-sales-return');
    expect(formData.initialLines).toEqual([{ originalLineItemId: line1Id, quantity: 3 }]);
    // Draft's own 3 units are excluded from credited count, so full 5 units remain available for editing
    const line1State = formData.lineStates.find((l) => l.original.originalLineItemId === line1Id);
    expect(line1State?.original.quantityMilli).toBe(5000);
    expect(line1State?.credited.quantityMilli).toBe(0);

    // Update the same draft
    const updated = expectSuccess(
      await saveCreditNoteDraft({
        id: created.id,
        original_invoice_id: inv1Id,
        reason: '02-post-sale-discount',
        line_items: [
          { original_line_item_id: line1Id, quantity: 2 },
          { original_line_item_id: line2Id, quantity: 1 },
        ],
      }),
    );
    expect(updated.id).toBe(created.id);
    const { rows: [savedDraft] } = await pg.query<{ issue_date: string }>(
      "SELECT to_char(issue_date, 'YYYY-MM-DD') AS issue_date FROM credit_notes WHERE id = $1",
      [created.id],
    );
    expect(savedDraft?.issue_date).toBe(todayIst);

    const reloaded = expectSuccess(
      await getCreditNoteFormData({
        invoiceId: inv1Id,
        creditNoteId: created.id,
      }),
    );
    expect(reloaded.initialReason).toBe('02-post-sale-discount');
    expect(reloaded.initialLines).toEqual(
      expect.arrayContaining([
        { originalLineItemId: line1Id, quantity: 2 },
        { originalLineItemId: line2Id, quantity: 1 },
      ]),
    );

    // Clean up draft via deleteCreditNoteDraft and confirm /credit-notes revalidation
    state.revalidatedPaths = [];
    expectSuccess(await deleteCreditNoteDraft({ id: created.id }));
    expect(state.revalidatedPaths).toContain('/credit-notes');
    expectFailure(await getCreditNoteFormData({ invoiceId: inv1Id, creditNoteId: created.id }), 'NOT_FOUND');
  });

  it('clamps stale draft line quantities if another credit note finalized concurrently', async () => {
    state.businessId = biz1;

    // Another credit note finalizes 3 of Item A (qty 5), leaving only 2 available
    const otherDraft = expectSuccess(
      await saveCreditNoteDraft({
        original_invoice_id: inv1Id,
        reason: '01-sales-return',
        issue_date: todayIst,
        line_items: [{ original_line_item_id: line1Id, quantity: 3 }],
      }),
    );
    expectSuccess(await finalizeCreditNote({ id: otherDraft.id }));

    // Simulate a pre-existing stale draft requesting 4 of Item A (now > remaining 2)
    const staleDraftId = await insertOne(
      pg,
      `INSERT INTO credit_notes (business_id, original_invoice_id, financial_year_id, credit_note_number, reason, lifecycle_status, status, subtotal_paise, total_tax_paise, grand_total_paise)
       VALUES ($1, $2, $3, 'DRAFT-CN-STALE', '01-sales-return', 'draft', 'active', 24000, 0, 24000) RETURNING id`,
      [biz1, inv1Id, fy1],
    );
    await pg.query(
      `INSERT INTO credit_note_line_items (credit_note_id, original_line_item_id, description, hsn_sac_code, quantity, unit_of_measurement, unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise)
       VALUES ($1, $2, 'Item A', '8471', 4.000, 'NOS', 6000, 24000, '0.00', 24000)`,
      [staleDraftId, line1Id],
    );

    const formData = expectSuccess(
      await getCreditNoteFormData({
        invoiceId: inv1Id,
        creditNoteId: staleDraftId,
      }),
    );

    expect(formData.initialLines).toEqual([{ originalLineItemId: line1Id, quantity: 2 }]);
    const line1State = formData.lineStates.find((l) => l.original.originalLineItemId === line1Id);
    expect(line1State?.credited.quantityMilli).toBe(3000);
    expect((line1State?.original.quantityMilli ?? 0) - (line1State?.credited.quantityMilli ?? 0)).toBe(2000);

    // Clean up stale draft and reject finalized credit note edit
    expectSuccess(await deleteCreditNoteDraft({ id: staleDraftId }));
    expectFailure(
      await getCreditNoteFormData({ invoiceId: inv1Id, creditNoteId: otherDraft.id }),
      'INVALID_STATUS',
    );
    expectFailure(await deleteCreditNoteDraft({ id: otherDraft.id }), 'CANNOT_DELETE_FINALIZED');
    const finalizedLines = await pg.query(
      'SELECT id FROM credit_note_line_items WHERE credit_note_id = $1',
      [otherDraft.id],
    );
    expect(finalizedLines.rows).toHaveLength(1);
  });

  it('keeps legacy drafts with unlinked lines out of the editor', async () => {
    state.businessId = biz1;
    const draft = expectSuccess(await saveCreditNoteDraft({
      original_invoice_id: invOtherId,
      reason: '01-sales-return',
      issue_date: todayIst,
      line_items: [{ original_line_item_id: lineOtherId, quantity: 1 }],
    }));
    // Recreate a row that could predate the NOT VALID linkage constraint.
    await pg.exec('ALTER TABLE credit_note_line_items DROP CONSTRAINT cnli_original_line_required');
    try {
      await pg.query(
        'UPDATE credit_note_line_items SET original_line_item_id = NULL WHERE credit_note_id = $1',
        [draft.id],
      );
      expectFailure(
        await getCreditNoteFormData({ invoiceId: invOtherId, creditNoteId: draft.id }),
        'CREDIT_NOTE_UNLINKED_LINES',
      );
    } finally {
      await pg.exec(
        'ALTER TABLE credit_note_line_items ADD CONSTRAINT cnli_original_line_required CHECK (original_line_item_id IS NOT NULL) NOT VALID',
      );
      expectSuccess(await deleteCreditNoteDraft({ id: draft.id }));
    }
  });

  it('rejects mismatched invoiceId and cross-tenant creditNoteId', async () => {
    state.businessId = biz1;
    const draftBiz1 = expectSuccess(
      await saveCreditNoteDraft({
        original_invoice_id: invOtherId,
        reason: '03-deficiency-in-service',
        issue_date: todayIst,
        line_items: [{ original_line_item_id: lineOtherId, quantity: 1 }],
      }),
    );

    // Mismatched invoiceId for same business
    expectFailure(
      await getCreditNoteFormData({ invoiceId: inv1Id, creditNoteId: draftBiz1.id }),
      'NOT_FOUND',
    );

    // Create draft in biz2 and try to load it while authenticated as biz1
    state.businessId = biz2;
    const draftBiz2 = expectSuccess(
      await saveCreditNoteDraft({
        original_invoice_id: invBiz2Id,
        reason: '01-sales-return',
        issue_date: todayIst,
        line_items: [{ original_line_item_id: lineBiz2Id, quantity: 1 }],
      }),
    );

    state.businessId = biz1;
    expectFailure(
      await getCreditNoteFormData({ invoiceId: inv1Id, creditNoteId: draftBiz2.id }),
      'NOT_FOUND',
    );
    expectFailure(await deleteCreditNoteDraft({ id: draftBiz2.id }), 'NOT_FOUND');
  });
});
