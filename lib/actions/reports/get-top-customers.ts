'use server';

import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { ActionError } from '@/lib/actions/_shared/errors';
import { db } from '@/lib/db/client';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { checkReportRange, reportRangeShape } from '@/lib/validations/report-range';

// BUG-02: same date rule as the Reports page and the exports; a bounded list size.
const getTopCustomersSchema = z
  .object({
    ...reportRangeShape,
    limit: z.number().int().min(1).max(50).default(10),
  })
  .superRefine(checkReportRange);

export interface TopCustomerRow {
  customer_id: string | null;
  customer_name: string;
  customer_gstin: string | null;
  total_revenue_paise: number;
}

export const getTopCustomers = createAuthenticatedAction(
  getTopCustomersSchema,
  async (input, context): Promise<TopCustomerRow[]> => {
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
          i.customer_id,
          coalesce(c.name, min(i.billing_name_snapshot), 'One-Time Customer') AS customer_name,
          coalesce(c.gstin, CASE WHEN min(i.billing_gstin_snapshot) = max(i.billing_gstin_snapshot)
            THEN min(i.billing_gstin_snapshot) END) AS customer_gstin,
          coalesce(i.customer_id::text, 'name:' || coalesce(i.billing_name_snapshot, '')) AS cust_key,
          coalesce(sum(i.grand_total_paise), 0)::bigint AS total_revenue_paise
        FROM invoices i
        LEFT JOIN customers c ON i.customer_id = c.id AND c.business_id = i.business_id
        WHERE i.business_id = ${businessId}::uuid
          AND i.lifecycle_status = 'finalized'
          AND i.invoice_date BETWEEN ${startDate}::date AND ${endDate}::date
        GROUP BY i.customer_id, c.name, c.gstin, cust_key
      ),
      cn_agg AS (
        SELECT
          coalesce(i.customer_id::text, 'name:' || coalesce(i.billing_name_snapshot, '')) AS cust_key,
          coalesce(sum(cn.grand_total_paise), 0)::bigint AS total_credited_paise
        FROM credit_notes cn
        INNER JOIN invoices i ON cn.original_invoice_id = i.id AND cn.business_id = i.business_id
        WHERE cn.business_id = ${businessId}::uuid
          AND cn.lifecycle_status = 'finalized'
          AND cn.status = 'active'
          AND cn.issue_date BETWEEN ${startDate}::date AND ${endDate}::date
        GROUP BY 1
      )
      SELECT
        inv.customer_id,
        inv.customer_name,
        inv.customer_gstin,
        (inv.total_revenue_paise - coalesce(cn.total_credited_paise, 0))::bigint AS total_revenue_paise
      FROM inv_agg inv
      LEFT JOIN cn_agg cn ON cn.cust_key = inv.cust_key
      WHERE (inv.total_revenue_paise - coalesce(cn.total_credited_paise, 0)) > 0
      ORDER BY total_revenue_paise DESC, inv.customer_name ASC, inv.cust_key ASC
      LIMIT ${limit}
    `);

    return (result.rows as Array<Record<string, unknown>>).map((row) => ({
      customer_id: (row.customer_id as string | null) ?? null,
      customer_name: (row.customer_name as string | null) || 'One-Time Customer',
      customer_gstin: (row.customer_gstin as string | null) ?? null,
      total_revenue_paise: Number(row.total_revenue_paise ?? 0),
    }));
  },
  'get-top-customers',
  { rateLimit: false },
);

