// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreditNoteDetail } from '@/components/app/credit-notes/credit-note-detail';
import { DeleteDraftButton } from '@/components/app/invoices/delete-draft-button';
import { InvoiceDetail } from '@/components/app/invoices/invoice-detail';
import { deleteCreditNoteDraft } from '@/lib/actions/credit-notes/delete-credit-note-draft';
import { finalizeCreditNote } from '@/lib/actions/credit-notes/finalize-credit-note';
import { deleteInvoiceDraft } from '@/lib/actions/invoices/delete-invoice-draft';
import { emailInvoice } from '@/lib/actions/invoices/email-invoice';
import { sendPaymentReminder } from '@/lib/actions/invoices/send-payment-reminder';
import { DEFAULT_INVOICE_DISPLAY_PREFS } from '@/lib/invoices/display-prefs';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/app/current-user-role', () => ({ useIsOwner: () => true, useCanEdit: () => true }));
vi.mock('@/lib/config/features', () => ({ CUSTOMER_EMAILS_ENABLED: true }));
vi.mock('@/components/app/credit-notes/credit-note-print-view', () => ({ CreditNotePrintView: () => null }));
vi.mock('@/components/app/credit-notes/void-credit-note-dialog', () => ({ VoidCreditNoteDialog: () => null }));
vi.mock('@/components/app/invoices/invoice-print-view', () => ({ InvoicePrintView: () => null }));
vi.mock('@/components/app/invoices/payment-section', () => ({ PaymentSection: () => null }));
vi.mock('@/components/app/subscription/upgrade-prompt-modal', () => ({ UpgradePromptModal: () => null }));
vi.mock('@/lib/actions/credit-notes/get-archived-credit-note-pdf-url', () => ({ getArchivedCreditNotePdfUrl: vi.fn() }));
vi.mock('@/lib/actions/invoices/get-archived-pdf-url', () => ({ getArchivedPdfUrl: vi.fn() }));
vi.mock('@/lib/actions/credit-notes/delete-credit-note-draft', () => ({ deleteCreditNoteDraft: vi.fn() }));
vi.mock('@/lib/actions/credit-notes/finalize-credit-note', () => ({ finalizeCreditNote: vi.fn() }));
vi.mock('@/lib/actions/invoices/delete-invoice-draft', () => ({ deleteInvoiceDraft: vi.fn() }));
vi.mock('@/lib/actions/invoices/email-invoice', () => ({ emailInvoice: vi.fn() }));
vi.mock('@/lib/actions/invoices/send-payment-reminder', () => ({ sendPaymentReminder: vi.fn() }));

const totals = {
  subtotal_paise: 10000, total_cgst_paise: 0, total_sgst_paise: 0,
  total_igst_paise: 0, total_tax_paise: 0, grand_total_paise: 10000,
};
const invoice = {
  ...totals, id: 'invoice', invoice_number: 'INV-1', invoice_date: '2025-04-01', due_date: '2025-04-02',
  business_name: 'Test business', city: null, seller_gstin_snapshot: null, phone: null, bank_name: null,
  bank_account_number: null, bank_ifsc: null, invoice_terms: null, billing_name_snapshot: 'Customer',
  billing_gstin_snapshot: null, billing_address_snapshot: null, place_of_supply_state_code: '27',
  lifecycle_status: 'finalized', payment_status: 'overdue', archival_status: 'archived',
  customer_email: 'customer@example.test', lineItems: [],
} as const;
const creditNote = {
  ...totals, id: 'credit-note', credit_note_number: '', issue_date: null, reason: '01-sales-return',
  lifecycle_status: 'draft', original_invoice_id: invoice.id, lineItems: [],
  business: { legal_name: 'Test business', gstin: '', state_code: '27' },
  originalInvoice: {
    id: invoice.id, invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date,
    place_of_supply_state_code: '27', grand_total_paise: invoice.grand_total_paise,
  },
};
const failure = { success: false, error: { code: 'TEST_FAILURE', message: 'Action failed' } } as const;

describe('confirmation dialog while the server action is pending', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.resetAllMocks();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function button(scope: ParentNode, label: string) {
    const result = Array.from(scope.querySelectorAll('button'))
      .find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label);
    expect(result, label).toBeDefined();
    return result!;
  }

  async function confirm(
    page: ReactNode, trigger: string, label: string, action: ReturnType<typeof vi.fn>,
  ) {
    let resolve!: (result: typeof failure) => void;
    action.mockReturnValue(new Promise<typeof failure>(done => { resolve = done; }));
    await act(async () => root.render(page));
    await act(async () => button(container, trigger).click());
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    const submit = button(dialog!, label);
    await act(async () => submit.click());

    expect(document.querySelector('[role="alertdialog"]')).toBe(dialog);
    expect(submit.disabled).toBe(true);
    expect(button(dialog!, 'Cancel').disabled).toBe(true);
    await act(async () => submit.click());
    expect(action).toHaveBeenCalledTimes(1);

    await act(async () => resolve(failure));
    expect(document.querySelector('[role="alertdialog"]:not([data-closed])')).toBeNull();
  }

  it('keeps the invoice draft deletion dialog busy and reports the result', async () => {
    const onError = vi.fn();
    await confirm(
      <DeleteDraftButton invoiceId={invoice.id} variant="button" onError={onError} />,
      'Delete draft invoice', 'Delete draft', vi.mocked(deleteInvoiceDraft),
    );
    expect(deleteInvoiceDraft).toHaveBeenCalledWith({ id: invoice.id });
    expect(onError).toHaveBeenCalledWith(failure.error.message);
  });

  it.each([
    ['Email', 'Send invoice', emailInvoice],
    ['Reminder', 'Send reminder', sendPaymentReminder],
  ] as const)('keeps the invoice %s dialog busy and reports the result', async (trigger, label, action) => {
    await confirm(
      <InvoiceDetail invoice={{ ...invoice, lineItems: [] }} businessStateCode="27" displayPrefs={DEFAULT_INVOICE_DISPLAY_PREFS} />,
      trigger, label, vi.mocked(action),
    );
    expect(action).toHaveBeenCalledWith({ invoiceId: invoice.id });
    expect(container.textContent).toContain(failure.error.message);
  });

  it.each([
    ['Finalize & Lock', 'Finalize Credit Note', finalizeCreditNote],
    ['Discard Draft', 'Delete Draft', deleteCreditNoteDraft],
  ] as const)('keeps the credit note %s dialog busy and reports the result', async (trigger, label, action) => {
    await confirm(<CreditNoteDetail creditNote={creditNote} />, trigger, label, vi.mocked(action));
    expect(action).toHaveBeenCalledWith({ id: creditNote.id });
    expect(container.textContent).toContain(failure.error.message);
  });
});
