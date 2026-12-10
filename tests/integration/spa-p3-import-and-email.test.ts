import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/lib/db/schema';
import * as workbookZip from '@/lib/import/bounded-workbook-zip';
import { MAX_ZIP_UNCOMPRESSED_BYTES, readImportFile } from '@/lib/import/read-file';
import { checkAgainstAccount } from '@/lib/import/prepare';
import type { CustomerColumnKey, ProductColumnKey } from '@/lib/import/columns';
import { assertCustomerEmailsEnabled, assertMayEmailCustomers } from '@/lib/email/send-guards';

const mocks = vi.hoisted(() => ({
  getRequestSession: vi.fn(),
  customerEmailsEnabled: false,
}));

vi.mock('@/lib/auth/request-session', () => ({
  getRequestSession: mocks.getRequestSession,
}));

vi.mock('@/lib/config/features', () => ({
  get CUSTOMER_EMAILS_ENABLED() {
    return mocks.customerEmailsEnabled;
  },
}));

vi.mock('@/lib/rate-limit/enforce', () => ({
  enforceRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));

vi.mock('@/lib/rate-limit/upstash', () => ({
  emailDailyCapLimiter: {},
}));

const DRIZZLE_DIR = join(process.cwd(), 'drizzle');

async function applyAllMigrations(pg: PGlite): Promise<void> {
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

describe('SPA-P3: .xlsx bounded validation, targeted duplicate lookup, and email guard short-circuiting', () => {
  let pg: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let bizId: string;
  const queries: string[] = [];

  beforeAll(async () => {
    pg = new PGlite();
    await applyAllMigrations(pg);
    db = drizzle(pg, { schema, logger: { logQuery: (q) => queries.push(q) } });

    bizId = randomUUID();
    await pg.query(
      `INSERT INTO businesses (id, legal_name, gstin, address_line1, city, state_code, pincode)
       VALUES ($1, 'Alpha Traders', '29ABCDE1234F1Z5', '1 Main St', 'Bengaluru', '29', '560001')`,
      [bizId],
    );

    // Seed existing customers (one registered with GSTIN, one unregistered, plus 20 unrelated rows)
    await pg.query(
      `INSERT INTO customers (business_id, name, gstin, state_code)
       VALUES ($1, 'Registered Buyer', '29ABCDE1234F1ZW', '29'),
              ($1, 'Sharma   Traders', NULL, '29')`,
      [bizId],
    );
    for (let i = 0; i < 20; i += 1) {
      await pg.query(
        `INSERT INTO customers (business_id, name, gstin, state_code)
         VALUES ($1, $2, NULL, '29')`,
        [bizId, `Unrelated Customer ${i}`],
      );
    }

    // Seed existing tax rate & product
    await pg.query(
      `INSERT INTO tax_rates (label, rate_percentage, is_active, effective_from)
       VALUES ('18%', '18.00', true, '2017-07-01')`,
    );
    await pg.query(
      `INSERT INTO products (business_id, name, hsn_sac_code, default_sale_price_paise)
       VALUES ($1, 'Widget   Pro', '8471', 10000)`,
      [bizId],
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  it('parses a bounded workbook copy, skips hidden sheets, and reads cached formula values', async () => {
    const wb = new ExcelJS.Workbook();
    const hidden = wb.addWorksheet('Hidden', { state: 'hidden' });
    hidden.addRow(['Secret']);
    const visible = wb.addWorksheet('Data');
    visible.addRow(['Name', 'Price']);
    visible.addRow(['Item A', { formula: '10+20', result: 30 }]);

    const bytes = Buffer.from(await wb.xlsx.writeBuffer());
    const normalize = vi.spyOn(workbookZip, 'normalizeWorkbookZip');
    try {
      const parsed = await readImportFile({ fileName: 'formulas.xlsx', base64: bytes.toString('base64') });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.header).toEqual(['Name', 'Price']);
      expect(parsed.rows).toEqual([{ rowNumber: 2, cells: ['Item A', '30'] }]);
      expect(normalize).toHaveBeenCalledExactlyOnceWith(bytes, 200, MAX_ZIP_UNCOMPRESSED_BYTES);
    } finally {
      normalize.mockRestore();
    }
  });

  it('queries only matching customer GSTINs and normalized names in checkAgainstAccount', async () => {
    const indexOf = new Map<CustomerColumnKey, number>([
      ['name', 0],
      ['gstin', 1],
      ['state', 2],
    ]);

    queries.length = 0;
    const result = await checkAgainstAccount(db, bizId, {
      ok: true,
      kind: 'customers',
      indexOf,
      rows: [
        { rowNumber: 2, cells: ['Dup Registered', '29abcde1234f1zw', 'Karnataka'] },
        { rowNumber: 3, cells: ['  sharma traders ', '', 'Karnataka'] },
        { rowNumber: 4, cells: ['Brand New Buyer', '', 'Karnataka'] },
      ],
    });

    expect(result.kind).toBe('customers');
    expect(result.rows.map((r) => r.status)).toEqual(['duplicate', 'duplicate', 'ready']);
    const customerQuery = queries.find((q) => q.includes('from "customers"'));
    expect(customerQuery).toBeDefined();
    expect(customerQuery?.toLowerCase()).toContain('in (');
  });

  it('queries only matching normalized product names and skips DB query when candidate keys are empty', async () => {
    const indexOf = new Map<ProductColumnKey, number>([
      ['name', 0],
      ['hsn_sac_code', 1],
      ['unit', 2],
      ['price', 3],
      ['gst_rate', 4],
    ]);

    queries.length = 0;
    const result = await checkAgainstAccount(db, bizId, {
      ok: true,
      kind: 'products',
      indexOf,
      rows: [
        { rowNumber: 2, cells: [' widget   pro ', '8471', 'PCS', '100', '18'] },
        { rowNumber: 3, cells: ['Fresh Item', '8472', 'PCS', '200', '18'] },
      ],
    });

    expect(result.kind).toBe('products');
    expect(result.rows.map((r) => r.status)).toEqual(['duplicate', 'ready']);
    const productQuery = queries.find((q) => q.includes('from "products"'));
    expect(productQuery).toBeDefined();
    expect(productQuery?.toLowerCase()).toContain('in (');

    // Blank names should not emit an invalid empty IN () query
    queries.length = 0;
    const emptyResult = await checkAgainstAccount(db, bizId, {
      ok: true,
      kind: 'products',
      indexOf,
      rows: [{ rowNumber: 2, cells: ['   ', '8472', 'NOS', '200', '18'] }],
    });
    expect(emptyResult.rows[0]?.status).toBe('error');
    expect(queries.some((q) => q.includes('from "products"'))).toBe(false);
  });

  it('uses the JavaScript name comparison for legacy whitespace and Unicode', async () => {
    await pg.query(
      'INSERT INTO customers (business_id, name, gstin, state_code) VALUES ($1, $2, NULL, $3)',
      [bizId, '\tLegacy\u00a0Buyer\t', '29'],
    );
    await pg.query(
      'INSERT INTO products (business_id, name, hsn_sac_code, default_sale_price_paise) VALUES ($1, $2, $3, 10000)',
      [bizId, '\tKelvin\u00a0\u212a\t', '8471'],
    );
    const customers = await checkAgainstAccount(db, bizId, {
      ok: true, kind: 'customers', indexOf: new Map([['name', 0], ['state', 1]]),
      rows: [{ rowNumber: 2, cells: ['legacy buyer', 'Karnataka'] }],
    });
    const products = await checkAgainstAccount(db, bizId, {
      ok: true, kind: 'products', indexOf: new Map([['name', 0], ['hsn_sac_code', 1], ['unit', 2], ['price', 3]]),
      rows: [{ rowNumber: 2, cells: ['kelvin k', '8471', 'PCS', '100'] }],
    });
    expect.soft(customers.rows[0]?.status).toBe('duplicate');
    expect(products.rows[0]?.status).toBe('duplicate');
  });

  it('requires verified email only for the permitted non-paid sending path', async () => {
    mocks.customerEmailsEnabled = false;
    expect(() => assertCustomerEmailsEnabled()).toThrow(
      'E-mailing customers is not available yet.',
    );

    mocks.customerEmailsEnabled = true;
    mocks.getRequestSession.mockClear();

    const business = {
      subscription_plan: 'free' as const,
      subscription_status: 'active' as const,
      subscription_ends_at: null,
      trial_ends_at: null,
    };
    await expect(assertMayEmailCustomers({ ...business, subscription_plan: 'professional' })).resolves.toBeUndefined();
    await expect(assertMayEmailCustomers({ ...business, subscription_status: 'suspended' }))
      .rejects.toMatchObject({ code: 'ACCOUNT_SUSPENDED' });
    expect(mocks.getRequestSession).not.toHaveBeenCalled();
    mocks.getRequestSession.mockResolvedValueOnce({ data: { user: { emailVerified: false } } });
    await expect(assertMayEmailCustomers(business)).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
    expect(mocks.getRequestSession).toHaveBeenCalledTimes(1);
  });
});
