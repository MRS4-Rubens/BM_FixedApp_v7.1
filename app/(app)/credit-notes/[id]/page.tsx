import { redirect } from 'next/navigation';
import { getCreditNote } from '@/lib/actions/credit-notes/get-credit-note';
import { getCreditNoteFormData } from '@/lib/actions/credit-notes/get-credit-note-form-data';
import { getCurrentAppUser } from '@/lib/auth/session';
import { canEditBusinessData } from '@/lib/auth/rbac';
import { CreditNoteDetail } from '@/components/app/credit-notes/credit-note-detail';
import { CreditNoteForm } from '@/components/app/credit-notes/credit-note-form';

// bounds after()-scheduled PDF archival started by finalize server actions
export const maxDuration = 60;

export default async function CreditNotePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const result = await getCreditNote({ id });

  if (!result.success) {
    if (result.error.code === 'UNAUTHORIZED') {
      redirect('/login');
    }
    return (
      <div className="w-full">
        <div className="p-4 bg-red-50 border border-red-200 text-red-800 rounded-md text-sm">
          <strong>Credit Note Not Found:</strong> {result.error.message}
        </div>
      </div>
    );
  }

  const creditNote = result.data;

  if (creditNote.lifecycle_status === 'draft') {
    const appUser = await getCurrentAppUser();
    if (appUser && canEditBusinessData(appUser.role)) {
      const formRes = await getCreditNoteFormData({
        invoiceId: creditNote.original_invoice_id,
        creditNoteId: creditNote.id,
      });

      if (formRes.success) {
        return (
          <CreditNoteForm
            originalInvoice={formRes.data.originalInvoice}
            previouslyCreditedPaise={formRes.data.previouslyCreditedPaise}
            previouslyCreditedExactPaise={formRes.data.previouslyCreditedExactPaise}
            invoiceExactTotalPaise={formRes.data.invoiceExactTotalPaise}
            business={formRes.data.business}
            initialLineStates={formRes.data.lineStates}
            existingCreditNoteId={creditNote.id}
            initialReason={formRes.data.initialReason}
            initialLines={formRes.data.initialLines}
          />
        );
      }
    }
  }

  return <CreditNoteDetail creditNote={creditNote} />;
}
