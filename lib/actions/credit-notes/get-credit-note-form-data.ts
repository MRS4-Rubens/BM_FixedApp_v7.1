'use server';

import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { loadCreditContext } from '@/lib/actions/_shared/credit-note-context';
import { ActionError } from '@/lib/actions/_shared/errors';
import { CreditNoteRuleError, milliToQuantity, quantityToMilli } from '@/lib/credit-notes/derivation';
import { db } from '@/lib/db/client';
import { businesses, creditNoteLineItems, creditNotes, invoices } from '@/lib/db/schema';
import type { CreditNoteReasonCode } from '@/lib/validations/credit-note';
import { parseStoredDisplayPrefs } from '@/lib/invoices/display-prefs';
import { creditNoteDeadlineIso, creditNoteDeadlineMessage } from '@/lib/invoices/credit-note-date-policy';
import { formatIstDateAsIso } from '@/lib/invoices/ist-date';

const getCreditNoteFormDataSchema = z
  .object({
    invoiceId: z.string().uuid('Valid invoice ID is required'),
    creditNoteId: z.string().uuid().optional(),
  })
  .strict();

export const getCreditNoteFormData = createAuthenticatedAction(
  getCreditNoteFormDataSchema,
  async (input, context) => {
    const businessId = context.appUser.business_id;
    if (!businessId) {
      throw new ActionError('Your account is not linked to a business profile.', { code: 'NO_BUSINESS_LINKED' });
    }

    // 1. Fetch original invoice (business-scoped)
    const invoiceRows = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, input.invoiceId), eq(invoices.business_id, businessId)));

    if (invoiceRows.length === 0) {
      throw new ActionError('Original invoice not found.', { code: 'NOT_FOUND' });
    }

    const originalInvoice = invoiceRows[0];

    if (originalInvoice.lifecycle_status !== 'finalized') {
      throw new ActionError('Credit notes can only be issued against finalized invoices.', { code: 'INVALID_STATUS' });
    }
    // MONEY-09: say so before the form opens when the CGST section 34 deadline for this invoice has passed.
    if (originalInvoice.invoice_date && formatIstDateAsIso(new Date()) > creditNoteDeadlineIso(originalInvoice.invoice_date)) {
      throw new ActionError(creditNoteDeadlineMessage(originalInvoice.invoice_date), { code: 'CREDIT_NOTE_PAST_DEADLINE' });
    }

    // 2. Fetch business profile, credit context, and optional draft prefill in parallel
    try {
      const [businessRows, ctx, draftData] = await Promise.all([
        db.select().from(businesses).where(eq(businesses.id, businessId)),
        loadCreditContext(db, {
          businessId,
          invoiceId: originalInvoice.id,
          excludeCreditNoteId: input.creditNoteId,
        }),
        input.creditNoteId
          ? Promise.all([
              db
                .select({
                  id: creditNotes.id,
                  original_invoice_id: creditNotes.original_invoice_id,
                  lifecycle_status: creditNotes.lifecycle_status,
                  reason: creditNotes.reason,
                })
                .from(creditNotes)
                .where(and(eq(creditNotes.id, input.creditNoteId), eq(creditNotes.business_id, businessId))),
              db
                .select({
                  original_line_item_id: creditNoteLineItems.original_line_item_id,
                  quantity: creditNoteLineItems.quantity,
                })
                .from(creditNoteLineItems)
                .where(eq(creditNoteLineItems.credit_note_id, input.creditNoteId))
                .orderBy(creditNoteLineItems.sort_order),
            ])
          : Promise.resolve(null),
      ]);
      if (businessRows.length === 0) throw new ActionError('Business not found.', { code: 'NOT_FOUND' });
      const business = businessRows[0];

      let initialReason: CreditNoteReasonCode | undefined;
      let initialLines: Array<{ originalLineItemId: string; quantity: number }> | undefined;

      if (draftData) {
        const [draftRows, draftLineRows] = draftData;
        const draft = draftRows[0];
        if (!draft || draft.original_invoice_id !== originalInvoice.id) {
          throw new ActionError('Draft credit note not found.', { code: 'NOT_FOUND' });
        }
        if (draft.lifecycle_status !== 'draft') {
          throw new ActionError('Finalized credit notes cannot be edited.', { code: 'INVALID_STATUS' });
        }
        initialReason = draft.reason as CreditNoteReasonCode;
        initialLines = [];
        for (const line of draftLineRows) {
          if (!line.original_line_item_id) continue;
          const lineState = ctx.states.get(line.original_line_item_id);
          if (!lineState) continue;
          const remainingMilli = Math.max(0, lineState.original.quantityMilli - lineState.credited.quantityMilli);
          if (remainingMilli <= 0) continue;
          const draftMilli = quantityToMilli(Number(line.quantity));
          const clampedMilli = Math.min(Math.max(0, draftMilli), remainingMilli);
          if (clampedMilli > 0) {
            initialLines.push({
              originalLineItemId: line.original_line_item_id,
              quantity: milliToQuantity(clampedMilli),
            });
          }
        }
      }

      const originalInvoiceData = {
        id: originalInvoice.id,
        invoice_number: originalInvoice.invoice_number,
        invoice_date: originalInvoice.invoice_date,
        customer_name: originalInvoice.billing_name_snapshot ?? '',
        billing_name: originalInvoice.billing_name_snapshot,
        recipient_gstin: originalInvoice.billing_gstin_snapshot,
        billing_gstin: originalInvoice.billing_gstin_snapshot,
        place_of_supply_state_code: originalInvoice.place_of_supply_state_code ?? business.state_code,
        supplier_state_code: business.state_code,
        gst_rate_type: (
          originalInvoice.gst_rate_type === 'inclusive' ? 'inclusive' : 'exclusive'
        ) as 'inclusive' | 'exclusive',
        grand_total_paise: originalInvoice.grand_total_paise,
        subtotal_paise: originalInvoice.subtotal_paise,
        total_tax_paise: originalInvoice.total_tax_paise,
      };

      return {
        originalInvoice: originalInvoiceData,
        invoice: originalInvoiceData,
        lineStates: Array.from(ctx.states.values()),
        previouslyCreditedPaise: ctx.otherCreditNotesGrandPaise,
        previouslyCreditedExactPaise: ctx.otherCreditNotesExactPaise,
        invoiceExactTotalPaise: ctx.invoiceExactTotalPaise,
        business: {
          id: business.id,
          legal_name: business.legal_name,
          trade_name: business.trade_name,
          gstin: business.gstin,
          state_code: business.state_code,
          // Quantity Format (Invoice Settings); the form widens it per line for older decimal quantities.
          quantity_decimals: parseStoredDisplayPrefs(business.invoice_display_prefs).quantityDecimals,
        },
        creditNoteFormat: business.credit_note_number_prefix,
        initialReason,
        initialLines,
      };
    } catch (error: unknown) {
      if (error instanceof ActionError) throw error;
      if (error instanceof CreditNoteRuleError) throw new ActionError(error.message, { code: error.code });
      throw error;
    }
  },
  'get-credit-note-form-data',
  { rateLimit: false },
);
