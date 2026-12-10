'use server';

import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { EDITOR_ROLES } from '@/lib/auth/rbac';
import { ActionError } from '@/lib/actions/_shared/errors';
import { db } from '@/lib/db/client';
import { creditNotes, creditNoteLineItems } from '@/lib/db/schema';
import { setLocalLockTimeout, toBusyActionError } from '@/lib/db/transaction';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';

const deleteCreditNoteDraftSchema = z.object({
  id: z.string().uuid('Valid credit note ID is required')
});

export const deleteCreditNoteDraft = createAuthenticatedAction(
  deleteCreditNoteDraftSchema,
  async (input, context) => {
    const businessId = context.appUser.business_id;
    if (!businessId) {
      throw new ActionError('Your account is not linked to a business profile.', { code: 'NO_BUSINESS_LINKED' });
    }

    let invoiceId: string;
    try {
      invoiceId = await db.transaction(async (tx) => {
        await setLocalLockTimeout(tx);
        const [creditNote] = await tx
          .select({ lifecycleStatus: creditNotes.lifecycle_status, invoiceId: creditNotes.original_invoice_id })
          .from(creditNotes)
          .where(and(eq(creditNotes.id, input.id), eq(creditNotes.business_id, businessId)))
          .for('update');

        if (!creditNote) {
          throw new ActionError('Credit note not found.', { code: 'NOT_FOUND' });
        }
        if (creditNote.lifecycleStatus !== 'draft') {
          throw new ActionError(
            'Finalized credit notes cannot be deleted under GST law. They are permanent tax records.',
            { code: 'CANNOT_DELETE_FINALIZED' }
          );
        }
        await tx.delete(creditNoteLineItems).where(eq(creditNoteLineItems.credit_note_id, input.id));
        await tx.delete(creditNotes).where(eq(creditNotes.id, input.id));
        return creditNote.invoiceId;
      });
    } catch (error: unknown) {
      throw toBusyActionError(error) ?? error;
    }

    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath('/invoices');
    revalidatePath('/credit-notes');

    return { success: true };
  },
  'delete-credit-note-draft',
  { roles: EDITOR_ROLES, requireActiveSubscription: true }
);
