import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { DbTransaction } from '@/lib/db/client';
import { customers, products, taxRates } from '@/lib/db/schema';
import { formatIstDateAsIso } from '@/lib/invoices/ist-date';
import { CUSTOMER_COLUMNS, PRODUCT_COLUMNS, type CustomerColumnKey, type ImportKind, type ProductColumnKey } from '@/lib/import/columns';
import { readImportFile, type SheetRow } from '@/lib/import/read-file';
import {
  checkCustomerRows,
  checkProductRows,
  customerNameKey,
  mapHeaders,
  productNameKey,
  type CheckedRow,
  type CustomerInsert,
  type ProductInsert,
} from '@/lib/import/validate-rows';

/**
 * Feature D: the two halves of an import, split so the slow part never runs while a lock is held.
 *  1. readAndMap: decode + parse + header mapping. No database, no lock.
 *  2. checkAgainstAccount: duplicates + tax-rate lookup + row checks. Runs on whatever executor it is given
 *     (a plain read for "check", the locked import transaction for "run"), so the run re-checks against the
 *     account exactly as it is at write time and never trusts an earlier preview.
 */
type Executor = Pick<DbTransaction, 'select'>;

export type ParsedImport =
  | { readonly ok: true; readonly kind: 'customers'; readonly rows: readonly SheetRow[]; readonly indexOf: ReadonlyMap<CustomerColumnKey, number> }
  | { readonly ok: true; readonly kind: 'products'; readonly rows: readonly SheetRow[]; readonly indexOf: ReadonlyMap<ProductColumnKey, number> }
  | { readonly ok: false; readonly code: string; readonly message: string };

export async function readAndMap(input: { kind: ImportKind; fileName: string; base64: string }): Promise<ParsedImport> {
  const sheet = await readImportFile({ fileName: input.fileName, base64: input.base64 });
  if (!sheet.ok) return { ok: false, code: sheet.code, message: sheet.message };
  if (input.kind === 'customers') {
    const mapped = mapHeaders(sheet.header, CUSTOMER_COLUMNS);
    if (!mapped.ok) return { ok: false, code: 'MISSING_COLUMNS', message: mapped.message };
    return { ok: true, kind: 'customers', rows: sheet.rows, indexOf: mapped.indexOf };
  }
  const mapped = mapHeaders(sheet.header, PRODUCT_COLUMNS);
  if (!mapped.ok) return { ok: false, code: 'MISSING_COLUMNS', message: mapped.message };
  return { ok: true, kind: 'products', rows: sheet.rows, indexOf: mapped.indexOf };
}

/** Active GST rates valid today, keyed by their "18.00"-style percentage. The newest row wins on a tie. */
export async function loadTaxRateIdsByPercent(executor: Executor, today: Date = new Date()): Promise<Map<string, string>> {
  const day = formatIstDateAsIso(today);
  const rows = await executor
    .select({ id: taxRates.id, rate: taxRates.rate_percentage })
    .from(taxRates)
    .where(
      and(
        eq(taxRates.is_active, true),
        lte(taxRates.effective_from, day),
        or(isNull(taxRates.effective_to), gte(taxRates.effective_to, day)),
      ),
    )
    .orderBy(desc(taxRates.effective_from));
  const byPercent = new Map<string, string>();
  for (const row of rows) {
    const key = Number(row.rate).toFixed(2);
    if (!byPercent.has(key)) byPercent.set(key, row.id);
  }
  return byPercent;
}

export type CheckedImport =
  | { readonly kind: 'customers'; readonly rows: readonly CheckedRow<CustomerInsert>[] }
  | { readonly kind: 'products'; readonly rows: readonly CheckedRow<ProductInsert>[] };

function cellAt(row: SheetRow, colIndex: number | undefined): string {
  return colIndex === undefined ? '' : (row.cells[colIndex] ?? '');
}

function matchImportNames(column: typeof customers.name | typeof products.name, names: string[]) {
  // For printable ASCII, C-locale folding matches the JavaScript name key.
  // Keep other names for the existing JavaScript comparison, which handles Unicode and whitespace.
  const normalized = sql`lower(regexp_replace(btrim(${column}) collate "C", ' +', ' ', 'g'))`;
  return or(inArray(normalized, names), sql`${column} collate "C" ~ '[^ -~]'`);
}

export async function checkAgainstAccount(
  executor: Executor,
  businessId: string,
  parsed: Extract<ParsedImport, { ok: true }>,
): Promise<CheckedImport> {
  if (parsed.kind === 'customers') {
    const nameCol = parsed.indexOf.get('name');
    const gstinCol = parsed.indexOf.get('gstin');
    const candidateGstinsSet = new Set<string>();
    const candidateNamesSet = new Set<string>();

    for (const row of parsed.rows) {
      const gstin = cellAt(row, gstinCol).trim().toUpperCase();
      if (gstin.length > 0) {
        candidateGstinsSet.add(gstin);
      } else {
        const nameKey = customerNameKey(cellAt(row, nameCol));
        if (nameKey.length > 0) candidateNamesSet.add(nameKey);
      }
    }

    const candidateGstins = Array.from(candidateGstinsSet);
    const candidateNames = Array.from(candidateNamesSet);
    const matchFilters = [
      ...(candidateGstins.length > 0 ? [inArray(sql`upper(${customers.gstin} collate "C")`, candidateGstins)] : []),
      ...(candidateNames.length > 0
        ? [and(or(isNull(customers.gstin), eq(customers.gstin, '')), matchImportNames(customers.name, candidateNames))]
        : []),
    ];

    const existing =
      matchFilters.length === 0
        ? []
        : await executor
            .select({ name: customers.name, gstin: customers.gstin })
            .from(customers)
            .where(
              and(
                eq(customers.business_id, businessId),
                matchFilters.length === 1 ? matchFilters[0] : or(...matchFilters),
              ),
            );

    const gstins = new Set(existing.flatMap((row) => (row.gstin ? [row.gstin.toUpperCase()] : [])));
    const unregisteredNames = new Set(existing.flatMap((row) => (row.gstin ? [] : [customerNameKey(row.name)])));
    return { kind: 'customers', rows: checkCustomerRows(parsed.rows, parsed.indexOf, gstins, unregisteredNames) };
  }

  const nameCol = parsed.indexOf.get('name');
  const candidateProductNamesSet = new Set<string>();
  for (const row of parsed.rows) {
    const nameKey = productNameKey(cellAt(row, nameCol));
    if (nameKey.length > 0) candidateProductNamesSet.add(nameKey);
  }
  const candidateProductNames = Array.from(candidateProductNamesSet);

  const [existing, rates] = await Promise.all([
    candidateProductNames.length === 0
      ? Promise.resolve([])
      : executor
          .select({ name: products.name })
          .from(products)
          .where(and(eq(products.business_id, businessId), matchImportNames(products.name, candidateProductNames))),
    loadTaxRateIdsByPercent(executor),
  ]);
  const names = new Set(existing.map((row) => productNameKey(row.name)));
  return { kind: 'products', rows: checkProductRows(parsed.rows, parsed.indexOf, names, rates) };
}

export interface ImportSummary {
  readonly total: number;
  readonly ready: number;
  readonly duplicates: number;
  readonly errors: number;
}

export function summarise(rows: readonly { status: 'ready' | 'duplicate' | 'error' }[]): ImportSummary {
  return {
    total: rows.length,
    ready: rows.filter((row) => row.status === 'ready').length,
    duplicates: rows.filter((row) => row.status === 'duplicate').length,
    errors: rows.filter((row) => row.status === 'error').length,
  };
}
