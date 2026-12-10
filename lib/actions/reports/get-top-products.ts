'use server';

import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { ActionError } from '@/lib/actions/_shared/errors';
import { db } from '@/lib/db/client';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { checkReportRange, reportRangeShape } from '@/lib/validations/report-range';

// BUG-02: same date rule as the Reports page and the exports; a bounded list size.
const getTopProductsSchema = z
  .object({
    ...reportRangeShape,
    limit: z.number().int().min(1).max(50).default(10),
  })
  .superRefine(checkReportRange);

export interface TopProductRow {
  product_id: string | null;
  product_name: string;
  hsn_sac_code: string;
  total_revenue_paise: number;
  total_quantity: number;
}

export const getTopProducts = createAuthenticatedAction(
  getTopProductsSchema,
  async (input, context): Promise<TopProductRow[]> => {
    const businessId = context.appUser.business_id;
    if (!businessId) {
      throw new ActionError('Your account is not linked to a business profile.', {
        code: 'NO_BUSINESS_LINKED',
      });
    }

    const { startDate, endDate, limit } = input;
    const result = await db.execute(sql`
      WITH inv_agg AS (
        SELECT
          ili.product_id,
          coalesce(p.name, min(nullif(trim(ili.description), '')), 'Ad-hoc / Other Items') AS product_name,
          coalesce(p.hsn_sac_code, min(trim(ili.hsn_sac_code))) AS hsn_sac_code,
          CASE
            WHEN ili.product_id IS NOT NULL THEN 'prod:' || ili.product_id::text
            ELSE 'desc:' || lower(trim(ili.description)) || '::' || lower(trim(ili.hsn_sac_code))
          END AS prod_key,
          coalesce(sum(ili.line_total_paise), 0)::bigint AS total_revenue_paise,
          coalesce(sum(ili.quantity::numeric), 0) AS total_quantity
        FROM invoice_line_items ili
        INNER JOIN invoices i ON ili.invoice_id = i.id
        LEFT JOIN products p ON ili.product_id = p.id AND p.business_id = i.business_id
        WHERE i.business_id = ${businessId}::uuid
          AND i.lifecycle_status = 'finalized'
          AND i.invoice_date BETWEEN ${startDate}::date AND ${endDate}::date
        GROUP BY ili.product_id, p.name, p.hsn_sac_code, prod_key
      ),
      cn_agg AS (
        SELECT
          CASE
            WHEN orig_ili.product_id IS NOT NULL THEN 'prod:' || orig_ili.product_id::text
            WHEN orig_ili.id IS NOT NULL
              THEN 'desc:' || lower(trim(orig_ili.description)) || '::' || lower(trim(orig_ili.hsn_sac_code))
            WHEN coalesce(cnli.product_id, legacy.product_id) IS NOT NULL
              THEN 'prod:' || coalesce(cnli.product_id, legacy.product_id)::text
            WHEN NOT coalesce(legacy.has_catalog_match, false)
              THEN 'desc:' || lower(trim(cnli.description)) || '::' || lower(trim(cnli.hsn_sac_code))
          END AS prod_key,
          coalesce(sum(cnli.line_total_paise), 0)::bigint AS total_revenue_paise,
          coalesce(sum(cnli.quantity::numeric), 0) AS total_quantity
        FROM credit_note_line_items cnli
        INNER JOIN credit_notes cn ON cnli.credit_note_id = cn.id
        LEFT JOIN invoice_line_items orig_ili
          ON orig_ili.id = cnli.original_line_item_id AND orig_ili.invoice_id = cn.original_invoice_id
        -- Migration 0017 deliberately left some legacy lines unlinked. Only infer a catalog
        -- product if all candidates agree, and collapse duplicate matches to one credit.
        LEFT JOIN LATERAL (
          SELECT
            CASE WHEN count(candidate.product_id) = count(*) AND count(DISTINCT candidate.product_id) = 1
              THEN min(candidate.product_id::text)::uuid END AS product_id,
            count(candidate.product_id) > 0 AS has_catalog_match
          FROM invoice_line_items candidate
          WHERE cnli.original_line_item_id IS NULL AND cnli.product_id IS NULL
            AND candidate.invoice_id = cn.original_invoice_id
            AND candidate.description = cnli.description
            AND candidate.hsn_sac_code = cnli.hsn_sac_code
            AND candidate.unit_price_paise = cnli.unit_price_paise
            AND candidate.tax_rate_percentage = cnli.tax_rate_percentage
        ) legacy ON cnli.original_line_item_id IS NULL AND cnli.product_id IS NULL
        WHERE cn.business_id = ${businessId}::uuid
          AND cn.lifecycle_status = 'finalized'
          AND cn.status = 'active'
          AND cn.issue_date BETWEEN ${startDate}::date AND ${endDate}::date
        GROUP BY 1
      )
      SELECT
        inv.product_id,
        inv.product_name,
        inv.hsn_sac_code,
        (inv.total_revenue_paise - coalesce(cn.total_revenue_paise, 0))::bigint AS total_revenue_paise,
        (inv.total_quantity - coalesce(cn.total_quantity, 0))::double precision AS total_quantity
      FROM inv_agg inv
      LEFT JOIN cn_agg cn ON cn.prod_key = inv.prod_key
      WHERE (inv.total_revenue_paise - coalesce(cn.total_revenue_paise, 0)) > 0
        AND (inv.total_quantity - coalesce(cn.total_quantity, 0)) > 0
      ORDER BY total_revenue_paise DESC, total_quantity DESC, inv.product_name ASC, inv.prod_key ASC
      LIMIT ${limit}
    `);

    return (result.rows as Array<Record<string, unknown>>).map((row) => ({
      product_id: (row.product_id as string | null) ?? null,
      product_name: (row.product_name as string | null) || 'Ad-hoc / Other Items',
      hsn_sac_code: String(row.hsn_sac_code ?? ''),
      total_revenue_paise: Number(row.total_revenue_paise ?? 0),
      total_quantity: Number(row.total_quantity ?? 0),
    }));
  },
  'get-top-products',
  { rateLimit: false },
);
