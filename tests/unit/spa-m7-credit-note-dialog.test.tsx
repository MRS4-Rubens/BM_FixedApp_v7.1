// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CurrentUserRoleProvider } from '@/components/app/current-user-role';
import { CreditNoteDetail } from '@/components/app/credit-notes/credit-note-detail';

const mocks = vi.hoisted(() => ({
  finalize: vi.fn(),
  remove: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }) }));
vi.mock('@/lib/actions/credit-notes/finalize-credit-note', () => ({ finalizeCreditNote: mocks.finalize }));
vi.mock('@/lib/actions/credit-notes/delete-credit-note-draft', () => ({ deleteCreditNoteDraft: mocks.remove }));
vi.mock('@/lib/actions/credit-notes/get-archived-credit-note-pdf-url', () => ({ getArchivedCreditNotePdfUrl: vi.fn() }));

const creditNote: ComponentProps<typeof CreditNoteDetail>['creditNote'] = {
  id: 'draft-credit',
  credit_note_number: 'DRAFT',
  lifecycle_status: 'draft',
  issue_date: null,
  reason: '01-sales-return',
  subtotal_paise: 10000,
  total_cgst_paise: 900,
  total_sgst_paise: 900,
  total_igst_paise: 0,
  total_tax_paise: 1800,
  grand_total_paise: 11800,
  business: { legal_name: 'Test Business', gstin: '27AAAAA1111A1Z5', state_code: '27' },
  original_invoice_id: 'original-invoice',
  originalInvoice: { id: 'original-invoice', invoice_number: 'INV-TEST', invoice_date: null, grand_total_paise: 23600 },
  lineItems: [],
};

function findButton(scope: ParentNode, label: string): HTMLButtonElement {
  const button = [...scope.querySelectorAll('button')].find((node) => node.textContent?.trim() === label);
  if (!button) throw new Error(`Button not found: ${label}`);
  return button;
}

it.each([
  { kind: 'finalize', trigger: 'Finalize & Lock', confirm: 'Finalize Credit Note', pending: 'Finalizing...', action: mocks.finalize },
  { kind: 'delete', trigger: 'Discard Draft', confirm: 'Delete Draft', pending: 'Deleting...', action: mocks.remove },
])('shows the $kind pending label inside the confirmation dialog', async ({ kind, trigger, confirm, pending, action }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const request = Promise.withResolvers<unknown>();
  action.mockReturnValueOnce(request.promise);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => root.render(
      <CurrentUserRoleProvider role="owner">
        <CreditNoteDetail creditNote={creditNote} />
      </CurrentUserRoleProvider>,
    ));
    await act(async () => findButton(host, trigger).click());
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog).not.toBeNull();

    await act(async () => findButton(dialog, confirm).click());
    expect(action).toHaveBeenCalledExactlyOnceWith({ id: creditNote.id });
    expect(findButton(dialog, pending).disabled).toBe(true);
    expect(findButton(dialog, 'Cancel').disabled).toBe(true);

    await act(async () => request.resolve({ success: true, data: { creditNoteNumber: 'CN-TEST' } }));
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
    if (kind === 'delete') {
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/invoices/original-invoice');
    } else {
      expect(host.textContent).toContain('Credit note finalized as CN-TEST');
      expect(mocks.push).not.toHaveBeenCalled();
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
