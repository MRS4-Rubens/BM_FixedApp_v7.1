// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useInvoiceSubmit } from '@/components/app/invoices/invoice-form/use-invoice-submit';
import type { InvoiceDraftInput } from '@/lib/validations/invoice';

const { saveDraft, finalize, push } = vi.hoisted(() => ({
  saveDraft: vi.fn(),
  finalize: vi.fn(),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/actions/invoices/save-invoice-draft', () => ({ saveInvoiceDraft: saveDraft }));
vi.mock('@/lib/actions/invoices/finalize-invoice', () => ({ finalizeInvoice: finalize }));

const invoiceId = '00000000-0000-4000-8000-000000000001';
const draft: InvoiceDraftInput = {
  billing_name: 'Test customer',
  place_of_supply_state_code: '29',
  gst_rate_type: 'exclusive',
  line_items: [],
};
const savedDraft = { success: true, data: { invoiceId } };
const uncertaintyMessage =
  'Could not confirm the result. Check the invoices list before trying again. The draft may have been saved or the invoice may already be finalized.';

describe('BUG-01: invoice finalization feedback', () => {
  let container: HTMLDivElement;
  let root: Root;
  let submit: ReturnType<typeof useInvoiceSubmit>;

  function Fixture() {
    submit = useInvoiceSubmit({ isPreviewVerified: true, setShowPreviewWarning: vi.fn() });
    return submit.globalError ? <div role="alert">{submit.globalError}</div> : null;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    saveDraft.mockReset().mockResolvedValue(savedDraft);
    finalize.mockReset().mockResolvedValue({ success: true, data: { invoiceId } });
    push.mockReset();
    container = document.createElement('div');
    root = createRoot(container);
    act(() => root.render(<Fixture />));
    act(() => submit.onFinalizeClick(draft));
    expect(submit.showFinalizeDialog).toBe(true);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  async function confirm(crossFinancialYear = false) {
    await act(async () => submit.executeFinalize(crossFinancialYear));
  }

  function expectError(message: string) {
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(submit.showFinalizeDialog).toBe(false);
    expect(submit.showCrossFyDialog).toBe(false);
    expect(submit.isFinalizing).toBe(false);
    expect(push).not.toHaveBeenCalled();
  }

  it('shows the warning and stops when the draft save rejects', async () => {
    saveDraft.mockRejectedValueOnce(new Error('internal network detail'));
    await confirm();
    expectError(uncertaintyMessage);
    expect(finalize).not.toHaveBeenCalled();
  });

  it('shows the warning when the finalize reply is lost and reuses the known draft on retry', async () => {
    finalize.mockRejectedValueOnce(new Error('internal network detail'));
    await confirm();
    expectError(uncertaintyMessage);

    act(() => submit.onFinalizeClick(draft));
    await confirm();
    expect(saveDraft).toHaveBeenNthCalledWith(2, { ...draft, id: invoiceId });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(push).toHaveBeenCalledExactlyOnceWith('/invoices/' + invoiceId);
  });

  it('closes the financial-year confirmation and shows the warning when that request rejects', async () => {
    finalize.mockResolvedValueOnce({
      success: false,
      error: { code: 'INVOICE_DATE_CROSS_FY', message: 'Confirm the previous financial year.' },
    }).mockRejectedValueOnce(new Error('internal network detail'));
    await confirm();
    expect(submit.showFinalizeDialog).toBe(false);
    expect(submit.showCrossFyDialog).toBe(true);
    expect(submit.isFinalizing).toBe(false);

    await confirm(true);
    expect(finalize).toHaveBeenLastCalledWith({ id: invoiceId, confirm_cross_financial_year: true });
    expectError(uncertaintyMessage);
  });

  it('preserves a known server rejection message', async () => {
    finalize.mockResolvedValueOnce({
      success: false,
      error: { code: 'INVALID_INVOICE', message: 'Correct the invoice details.' },
    });
    await confirm();
    expectError('Correct the invoice details.');
  });
});
