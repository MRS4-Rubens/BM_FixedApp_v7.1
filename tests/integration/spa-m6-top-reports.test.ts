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
  userId: 'a0000000-0000-4000-8000-000000000006',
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

import { getTopProducts } from '@/lib/actions/reports/get-top-products';
import { getTopCustomers } from '@/lib/actions/reports/get-top-customers';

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

describe('SPA-M6: getTopProducts & getTopCustomers SQL CTE parity & edge cases (PGlite)', () => {
  let pg: PGlite;
  let biz1: string;
  let biz2: string;
  let fy1: string;
  let prodA: string;
  let prodB: string;
  let cust1: string;
  const statements: string[] = [];

  beforeAll(async () => {
    pg = new PGlite();
    await applyMigrations(pg);
    state.db = drizzle(pg, { schema, logger: { logQuery: (query) => statements.push(query) } });

    biz1 = randomUUID();
    biz2 = randomUUID();
    fy1 = randomUUID();
    const fy2 = randomUUID();
    prodA = randomUUID();
    prodB = randomUUID();
    cust1 = randomUUID();
    const cust2 = randomUUID();

    await pg.query(
      `INSERT INTO businesses (id, legal_name, gstin, address_line1, city, state_code, pincode)
       VALUES ($1, 'Alpha Corp', '27AAAAA1111A1Z5', '10 Main', 'Mumbai', '27', '400001'),
              ($2, 'Beta Corp', '29BBBBB2222B1Z6', '20 Side', 'Bengaluru', '29', '560001')`,
      [biz1, biz2],
    );
    await pg.query(
      `INSERT INTO financial_years (id, business_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-27', '2026-04-01', '2027-03-31', true),
              ($3, $4, '2026-27', '2026-04-01', '2027-03-31', true)`,
      [fy1, biz1, fy2, biz2],
    );
    await pg.query(
      `INSERT INTO products (id, business_id, name, hsn_sac_code, default_sale_price_paise)
       VALUES ($1, $3, 'Widget Pro', '8471', 10000),
              ($2, $3, 'Gadget Lite', '8472', 5000)`,
      [prodA, prodB, biz1],
    );
    await pg.query(
      `INSERT INTO customers (id, business_id, name, gstin, state_code)
       VALUES ($1, $3, 'Saved Buyer Ltd', '27CCCCC3333C1Z7', '27'),
              ($2, $4, 'Other Biz Buyer', '29DDDDD4444D1Z8', '29')`,
      [cust1, cust2, biz1, biz2],
    );

    // Helper: insert draft -> insert line items -> finalize (respects DB-001 immutability triggers)
    const inv1 = randomUUID();
    const ili1 = randomUUID();
    const ili2 = randomUUID();
    const ili3 = randomUUID();
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, customer_id, financial_year_id, invoice_number,
         lifecycle_status, invoice_date, billing_name_snapshot, billing_gstin_snapshot,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, $3, $4, 'DRAFT-1', 'draft', '2026-12-05',
         'Saved Buyer Ltd', '27CCCCC3333C1Z7', 80000, 0, 80000
       )`,
      [inv1, biz1, cust1, fy1],
    );
    await pg.query(
      `INSERT INTO invoice_line_items (
         id, invoice_id, product_id, description, hsn_sac_code, quantity, unit_of_measurement,
         unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES
         ($1, $4, $5, 'Widget Pro', '8471', 5, 'PCS', 10000, 50000, 0, 50000, 0),
         ($2, $4, NULL, 'Consulting Fee', '998314', 2, 'HRS', 10000, 20000, 0, 20000, 1),
         ($3, $4, NULL, 'Consulting Fee', '998314', 1, 'HRS', 10000, 10000, 0, 10000, 2)`,
      [ili1, ili2, ili3, inv1, prodA],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 1, invoice_number = 'INV-2627-0001',
         finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
         seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '27AAAAA1111A1Z5'
       WHERE id = $1`,
      [inv1],
    );

    const inv2 = randomUUID();
    const ili4 = randomUUID();
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, customer_id, financial_year_id, invoice_number,
         lifecycle_status, invoice_date, billing_name_snapshot,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, NULL, $3, 'DRAFT-2', 'draft', '2026-12-06',
         'Walk-in Client', 20000, 0, 20000
       )`,
      [inv2, biz1, fy1],
    );
    await pg.query(
      `INSERT INTO invoice_line_items (
         id, invoice_id, product_id, description, hsn_sac_code, quantity, unit_of_measurement,
         unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES ($1, $2, $3, 'Gadget Lite', '8472', 4, 'PCS', 5000, 20000, 0, 20000, 0)`,
      [ili4, inv2, prodB],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 2, invoice_number = 'INV-2627-0002',
         finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
         seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '27AAAAA1111A1Z5'
       WHERE id = $1`,
      [inv2],
    );

    const inv3 = randomUUID();
    const ili5 = randomUUID();
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, customer_id, financial_year_id, invoice_number,
         lifecycle_status, invoice_date, billing_name_snapshot,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, NULL, $3, 'DRAFT-3', 'draft', '2026-12-07',
         'Cash VIP', 35000, 0, 35000
       )`,
      [inv3, biz1, fy1],
    );
    await pg.query(
      `INSERT INTO invoice_line_items (
         id, invoice_id, product_id, description, hsn_sac_code, quantity, unit_of_measurement,
         unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES ($1, $2, NULL, 'Custom Service', '998319', 1, 'PCS', 35000, 35000, 0, 35000, 0)`,
      [ili5, inv3],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 3, invoice_number = 'INV-2627-0003',
         finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
         seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '27AAAAA1111A1Z5'
       WHERE id = $1`,
      [inv3],
    );

    const cn1 = randomUUID();
    await pg.query(
      `INSERT INTO credit_notes (
         id, business_id, original_invoice_id, financial_year_id,
         credit_note_number, reason, lifecycle_status, status, issue_date,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, $3, $4, 'CN-DRAFT-1', 'Partial return', 'draft', 'active', '2026-12-08',
         20000, 0, 20000
       )`,
      [cn1, biz1, inv1, fy1],
    );
    await pg.query(
      `INSERT INTO credit_note_line_items (
         id, credit_note_id, original_line_item_id, product_id, description, hsn_sac_code,
         quantity, unit_of_measurement, unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES
         ($1, $3, $4, NULL, 'Widget Pro', '8471', 1, 'PCS', 10000, 10000, 0, 10000, 0),
         ($2, $3, $5, NULL, '  consulting fee  ', '998314', 1, 'HRS', 10000, 10000, 0, 10000, 1)`,
      [randomUUID(), randomUUID(), cn1, ili1, ili2],
    );
    await pg.query(
      `UPDATE credit_notes SET lifecycle_status = 'finalized', credit_note_sequence = 1, credit_note_number = 'CN-2627-0001',
         finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
         seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '27AAAAA1111A1Z5'
       WHERE id = $1`,
      [cn1],
    );

    const cn2 = randomUUID();
    await pg.query(
      `INSERT INTO credit_notes (
         id, business_id, original_invoice_id, financial_year_id,
         credit_note_number, reason, lifecycle_status, status, issue_date,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, $3, $4, 'CN-DRAFT-2', 'Full return', 'draft', 'active', '2026-12-08',
         20000, 0, 20000
       )`,
      [cn2, biz1, inv2, fy1],
    );
    await pg.query(
      `INSERT INTO credit_note_line_items (
         id, credit_note_id, original_line_item_id, product_id, description, hsn_sac_code,
         quantity, unit_of_measurement, unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES ($1, $2, $3, $4, 'Gadget Lite', '8472', 4, 'PCS', 5000, 20000, 0, 20000, 0)`,
      [randomUUID(), cn2, ili4, prodB],
    );
    await pg.query(
      `UPDATE credit_notes SET lifecycle_status = 'finalized', credit_note_sequence = 2, credit_note_number = 'CN-2627-0002',
         finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
         seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '27AAAAA1111A1Z5'
       WHERE id = $1`,
      [cn2],
    );

    const cnVoid = randomUUID();
    await pg.query(
      `INSERT INTO credit_notes (
         id, business_id, original_invoice_id, financial_year_id,
         credit_note_number, reason, lifecycle_status, status, issue_date,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, $3, $4, 'CN-DRAFT-3', 'Voided', 'draft', 'active', '2026-12-08',
         35000, 0, 35000
       )`,
      [cnVoid, biz1, inv3, fy1],
    );
    await pg.query(
      `INSERT INTO credit_note_line_items (
         id, credit_note_id, original_line_item_id, product_id, description, hsn_sac_code,
         quantity, unit_of_measurement, unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES ($1, $2, $3, NULL, 'Custom Service', '998319', 1, 'PCS', 35000, 35000, 0, 35000, 0)`,
      [randomUUID(), cnVoid, ili5],
    );
    await pg.query(
      `UPDATE credit_notes SET lifecycle_status = 'finalized', credit_note_sequence = 3, credit_note_number = 'CN-2627-0003',
         finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
         seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '27AAAAA1111A1Z5'
       WHERE id = $1`,
      [cnVoid],
    );
    await pg.query(`UPDATE credit_notes SET status = 'voided', voided_at = now(), void_reason = 'mistake' WHERE id = $1`, [cnVoid]);

    const invBiz2 = randomUUID();
    await pg.query(
      `INSERT INTO invoices (
         id, business_id, customer_id, financial_year_id, invoice_number,
         lifecycle_status, invoice_date, billing_name_snapshot, billing_gstin_snapshot,
         subtotal_paise, total_tax_paise, grand_total_paise
       ) VALUES (
         $1, $2, $3, $4, 'DRAFT-B2', 'draft', '2026-12-05',
         'Other Biz Buyer', '29DDDDD4444D1Z8', 999000, 0, 999000
       )`,
      [invBiz2, biz2, cust2, fy2],
    );
    await pg.query(
      `INSERT INTO invoice_line_items (
         id, invoice_id, product_id, description, hsn_sac_code, quantity, unit_of_measurement,
         unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
       ) VALUES ($1, $2, NULL, 'Other Biz Item', '998399', 1, 'PCS', 999000, 999000, 0, 999000, 0)`,
      [randomUUID(), invBiz2],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized', invoice_sequence = 1, invoice_number = 'INV-2627-0001',
         finalized_at = now(), seller_name_snapshot = 'Beta Corp', seller_address_snapshot = '{"line1":"20 Side"}'::jsonb,
         seller_state_code_snapshot = '29', seller_snapshot_source = 'captured_at_finalization', seller_gstin_snapshot = '29BBBBB2222B1Z6'
       WHERE id = $1`,
      [invBiz2],
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  it('getTopProducts uses original_line_item_id, excludes zeroed/voided items, ranks accurately, and enforces SQL LIMIT', async () => {
    state.businessId = biz1;

    // Net expected for biz1:
    // 1. Widget Pro: 50,000 - 10,000 = 40,000 (qty 4) — matched via original_line_item_id even though cnli.product_id was NULL!
    // 2. Custom Service: 35,000 (qty 1) — voided CN ignored!
    // 3. Consulting Fee: (20,000 + 10,000) - 10,000 = 20,000 (qty 2) — duplicate invoice lines NOT double-counted, case/whitespace matched!
    // 4. Gadget Lite: 20,000 - 20,000 = 0 -> excluded!
    const allRes = await getTopProducts({ startDate: '2026-12-01', endDate: '2026-12-31', limit: 10 });
    expect(allRes.success).toBe(true);
    if (!allRes.success) return;

    expect(allRes.data).toEqual([
      { product_id: prodA, product_name: 'Widget Pro', hsn_sac_code: '8471', total_revenue_paise: 40000, total_quantity: 4 },
      { product_id: null, product_name: 'Custom Service', hsn_sac_code: '998319', total_revenue_paise: 35000, total_quantity: 1 },
      { product_id: null, product_name: 'Consulting Fee', hsn_sac_code: '998314', total_revenue_paise: 20000, total_quantity: 2 },
    ]);

    const limitedRes = await getTopProducts({ startDate: '2026-12-01', endDate: '2026-12-31', limit: 2 });
    expect(limitedRes.success).toBe(true);
    if (limitedRes.success) {
      expect(limitedRes.data).toHaveLength(2);
      expect(limitedRes.data.map((r) => r.product_name)).toEqual(['Widget Pro', 'Custom Service']);
    }
  });

  it('getTopCustomers computes net revenue, handles one-time vs saved customers, enforces LIMIT and business isolation', async () => {
    state.businessId = biz1;

    // Expected for biz1:
    // 1. Saved Buyer Ltd: 80,000 - 20,000 = 60,000
    // 2. Cash VIP (one-time): 35,000 (voided CN ignored)
    // 3. Walk-in Client (one-time): 20,000 - 20,000 = 0 -> excluded!
    const allRes = await getTopCustomers({ startDate: '2026-12-01', endDate: '2026-12-31', limit: 10 });
    expect(allRes.success).toBe(true);
    if (!allRes.success) return;

    expect(allRes.data).toEqual([
      { customer_id: cust1, customer_name: 'Saved Buyer Ltd', customer_gstin: '27CCCCC3333C1Z7', total_revenue_paise: 60000 },
      { customer_id: null, customer_name: 'Cash VIP', customer_gstin: null, total_revenue_paise: 35000 },
    ]);

    const limitedRes = await getTopCustomers({ startDate: '2026-12-01', endDate: '2026-12-31', limit: 1 });
    expect(limitedRes.success).toBe(true);
    if (limitedRes.success) {
      expect(limitedRes.data).toHaveLength(1);
      expect(limitedRes.data[0]?.customer_name).toBe('Saved Buyer Ltd');
    }

    // Tenant isolation check on biz2
    state.businessId = biz2;
    const biz2Prods = await getTopProducts({ startDate: '2026-12-01', endDate: '2026-12-31', limit: 10 });
    const biz2Custs = await getTopCustomers({ startDate: '2026-12-01', endDate: '2026-12-31', limit: 10 });
    expect(biz2Prods.success && biz2Prods.data.map((p) => p.product_name)).toEqual(['Other Biz Item']);
    expect(biz2Custs.success && biz2Custs.data.map((c) => c.customer_name)).toEqual(['Other Biz Buyer']);
  });

  it('groups renamed invoice lines and changed billing snapshots once and deducts linked and legacy credits once', async () => {
    state.businessId = biz1;
    const firstInvoice = randomUUID();
    const secondInvoice = randomUUID();
    const originalLine = randomUUID();
    const linkedCredit = randomUUID();
    const legacyCredit = randomUUID();

    await pg.query(
      `INSERT INTO invoices (
        id, business_id, customer_id, financial_year_id, invoice_number, invoice_date,
        billing_name_snapshot, billing_gstin_snapshot, subtotal_paise, grand_total_paise
      ) VALUES
        ($1, $3, $4, $5, 'SPA-M6-JAN-1', '2027-01-04', 'Former Buyer Name', NULL, 20000, 20000),
        ($2, $3, $4, $5, 'SPA-M6-JAN-2', '2027-01-05', 'Later Buyer Name', '27EEEEE4444E1Z1', 20000, 20000)`,
      [firstInvoice, secondInvoice, biz1, cust1, fy1],
    );
    await pg.query(
      `INSERT INTO invoice_line_items (
        id, invoice_id, product_id, description, hsn_sac_code, quantity, unit_of_measurement,
        unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
      ) VALUES
        ($1, $2, $4, 'Former Widget Description', '8471', 1, 'PCS', 10000, 10000, 0, 10000, 0),
        (gen_random_uuid(), $2, $4, 'Former Widget Description', '8471', 1, 'PCS', 10000, 10000, 0, 10000, 1),
        (gen_random_uuid(), $3, $4, 'Later Widget Description', '8473', 2, 'PCS', 10000, 20000, 0, 20000, 0)`,
      [originalLine, firstInvoice, secondInvoice, prodA],
    );
    await pg.query(
      `UPDATE invoices SET lifecycle_status = 'finalized',
        invoice_sequence = CASE WHEN id = $1 THEN 4 ELSE 5 END,
        finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
        seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization',
        seller_gstin_snapshot = '27AAAAA1111A1Z5' WHERE id IN ($1, $2)`,
      [firstInvoice, secondInvoice],
    );
    await pg.query(
      `INSERT INTO credit_notes (
        id, business_id, original_invoice_id, financial_year_id, credit_note_number, reason,
        issue_date, subtotal_paise, grand_total_paise
      ) VALUES
        ($1, $3, $4, $5, 'SPA-M6-CN-LINKED', 'Linked return', '2027-01-06', 10000, 10000),
        ($2, $3, $4, $5, 'SPA-M6-CN-LEGACY', 'Legacy return', '2027-01-07', 10000, 10000)`,
      [linkedCredit, legacyCredit, biz1, firstInvoice, fy1],
    );
    const insertCreditLine = (id: string, line: string | null) => pg.query(
      `INSERT INTO credit_note_line_items (
        credit_note_id, original_line_item_id, description, hsn_sac_code, quantity, unit_of_measurement,
        unit_price_paise, taxable_value_paise, tax_rate_percentage, line_total_paise, sort_order
      ) VALUES ($1, $2, 'Former Widget Description', '8471', 1, 'PCS', 10000, 10000, 0, 10000, 0)`,
      [id, line],
    );
    await insertCreditLine(linkedCredit, originalLine);
    // Recreate migration 0017's permitted legacy state in the disposable fixture.
    await pg.exec('ALTER TABLE credit_note_line_items DROP CONSTRAINT cnli_original_line_required');
    try {
      await insertCreditLine(legacyCredit, null);
    } finally {
      await pg.exec(`ALTER TABLE credit_note_line_items ADD CONSTRAINT cnli_original_line_required
        CHECK (original_line_item_id IS NOT NULL) NOT VALID`);
    }
    await pg.query(
      `UPDATE credit_notes SET lifecycle_status = 'finalized',
        credit_note_sequence = CASE WHEN id = $1 THEN 4 ELSE 5 END,
        finalized_at = now(), seller_name_snapshot = 'Alpha Corp', seller_address_snapshot = '{"line1":"10 Main"}'::jsonb,
        seller_state_code_snapshot = '27', seller_snapshot_source = 'captured_at_finalization',
        seller_gstin_snapshot = '27AAAAA1111A1Z5' WHERE id IN ($1, $2)`,
      [linkedCredit, legacyCredit],
    );

    const period = { startDate: '2027-01-01', endDate: '2027-01-31', limit: 10 };
    statements.length = 0;
    const products = await getTopProducts(period);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/limit \$/i);
    const customers = await getTopCustomers(period);
    expect(statements).toHaveLength(2);
    expect(statements[1]).toMatch(/limit \$/i);
    expect.soft(products).toMatchObject({ success: true, data: [
      { product_id: prodA, product_name: 'Widget Pro', hsn_sac_code: '8471', total_revenue_paise: 20000, total_quantity: 2 },
    ] });
    expect(customers).toMatchObject({ success: true, data: [
      { customer_id: cust1, customer_name: 'Saved Buyer Ltd', customer_gstin: '27CCCCC3333C1Z7', total_revenue_paise: 20000 },
    ] });
  });
});
