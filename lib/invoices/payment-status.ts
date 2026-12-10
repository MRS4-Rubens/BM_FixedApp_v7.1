import { and, eq, sql } from 'drizzle-orm';
import { invoices } from '@/lib/db/schema';
import type { DbTransaction } from '@/lib/db/client';
import { ActionError } from '@/lib/actions/_shared/errors';
import {
  computeNetBillPaise,
  computePaymentStatus,
  computeRefundDuePaise,
  refundsExceedOverpayment,
  type PaymentStatus,
} from './settlement';

export { computeNetBillPaise, computePaymentStatus, type PaymentStatus } from './settlement';

export interface InvoiceBalance {
  readonly netBillPaise: number;
  readonly totalCreditedPaise: number;
  /** Active money received from the customer. */
  readonly receivedPaise: number;
  /** Active money paid back to the customer. */
  readonly refundedPaise: number;
  /** NET kept = received − refunded. Settles the bill. */
  readonly activePaidPaise: number;
  /** Still owed BY the customer. */
  readonly remainingPaise: number;
  /** Owed back TO the customer. */
  readonly refundDuePaise: number;
  /** Earliest active finalized credit note issue date (YYYY-MM-DD), if any. */
  readonly firstCreditDate?: string | null;
}

function toSafePaise(value: unknown): number {
  const parsed = Number(value ?? 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('Unexpected aggregate value while computing invoice balance.');
  }
  return parsed;
}

export type LockedInvoice = {
  readonly id: string;
  readonly business_id: string;
  readonly grand_total_paise: number;
};

/** PRECONDITION: the caller holds the invoice row lock (lockFinalizedInvoice) so these sums cannot change concurrently. */
export async function loadInvoiceBalance(tx: DbTransaction, invoice: LockedInvoice): Promise<InvoiceBalance> {
  const { id: invoiceId, business_id: businessId } = invoice;
  const result = await tx.execute<{
    received: string | number;
    refunded: string | number;
    credited: string | number;
    first_credit_date: string | null;
  }>(sql`
    SELECT p.received, p.refunded, cn.credited, cn.first_credit_date
    FROM (
      SELECT
        coalesce(sum(amount_paise) filter (where kind = 'payment'), 0) AS received,
        coalesce(sum(amount_paise) filter (where kind = 'refund'), 0) AS refunded
      FROM payments
      WHERE invoice_id = ${invoiceId}::uuid
        AND business_id = ${businessId}::uuid
        AND status = 'active'
    ) p
    CROSS JOIN (
      SELECT
        coalesce(sum(grand_total_paise), 0) AS credited,
        to_char(min(issue_date), 'YYYY-MM-DD') AS first_credit_date
      FROM credit_notes
      WHERE original_invoice_id = ${invoiceId}::uuid
        AND business_id = ${businessId}::uuid
        AND lifecycle_status = 'finalized'
        AND status = 'active'
    ) cn
  `);

  const row = result.rows[0];
  const receivedPaise = toSafePaise(row?.received);
  const refundedPaise = toSafePaise(row?.refunded);
  const activePaidPaise = receivedPaise - refundedPaise;
  const totalCreditedPaise = toSafePaise(row?.credited);
  const netBillPaise = computeNetBillPaise(invoice.grand_total_paise, totalCreditedPaise);
  return {
    netBillPaise,
    totalCreditedPaise,
    receivedPaise,
    refundedPaise,
    activePaidPaise,
    remainingPaise: Math.max(0, netBillPaise - activePaidPaise),
    refundDuePaise: computeRefundDuePaise(netBillPaise, activePaidPaise),
    firstCreditDate: row?.first_credit_date ?? null,
  };
}

/** Computes the post-insert InvoiceBalance in memory while holding the invoice row lock. */
export function applyPaymentDeltaToBalance(
  balance: InvoiceBalance,
  delta: { readonly kind: 'payment' | 'refund'; readonly amountPaise: number },
): InvoiceBalance {
  const receivedPaise =
    delta.kind === 'payment' ? balance.receivedPaise + delta.amountPaise : balance.receivedPaise;
  const refundedPaise =
    delta.kind === 'refund' ? balance.refundedPaise + delta.amountPaise : balance.refundedPaise;
  const activePaidPaise = receivedPaise - refundedPaise;
  return {
    netBillPaise: balance.netBillPaise,
    totalCreditedPaise: balance.totalCreditedPaise,
    receivedPaise,
    refundedPaise,
    activePaidPaise,
    remainingPaise: Math.max(0, balance.netBillPaise - activePaidPaise),
    refundDuePaise: computeRefundDuePaise(balance.netBillPaise, activePaidPaise),
    firstCreditDate: balance.firstCreditDate ?? null,
  };
}

/** Shown when a change would leave more refunded than was ever overpaid (see refundsExceedOverpayment). */
const REFUND_NOT_COVERED_MESSAGE =
  'This would leave more refunded to the customer than they overpaid. Void the refund entry first, then try again.';

/**
 * Recomputes and persists invoices.payment_status AND refund_due_paise. Same precondition as loadInvoiceBalance.
 * Also enforces the refund rule after EVERY money change (record payment/refund, void payment/refund, finalize or
 * void credit note): if refunds would exceed the overpayment, it throws and the whole transaction rolls back.
 */
export async function recomputePaymentStatus(
  tx: DbTransaction,
  invoice: LockedInvoice,
  options: { readonly refundNotCoveredMessage?: string; readonly precomputedBalance?: InvoiceBalance } = {},
): Promise<InvoiceBalance & { readonly status: PaymentStatus }> {
  const balance = options.precomputedBalance ?? await loadInvoiceBalance(tx, invoice);
  if (refundsExceedOverpayment(balance.netBillPaise, balance.receivedPaise, balance.refundedPaise)) {
    throw new ActionError(options.refundNotCoveredMessage ?? REFUND_NOT_COVERED_MESSAGE, { code: 'REFUND_NOT_COVERED' });
  }
  const status = computePaymentStatus(balance.netBillPaise, balance.activePaidPaise);
  const updated = await tx
    .update(invoices)
    .set({ payment_status: status, refund_due_paise: balance.refundDuePaise })
    .where(and(eq(invoices.id, invoice.id), eq(invoices.business_id, invoice.business_id)))
    .returning({ id: invoices.id });

  if (updated.length !== 1) {
    throw new Error('Invoice payment status update affected an unexpected number of rows.');
  }

  return { ...balance, status };
}

