// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { InvoiceDetail } from '@/components/app/invoices/invoice-detail';
import { DEFAULT_INVOICE_DISPLAY_PREFS } from '@/lib/invoices/display-prefs';

const template = vi.hoisted(() => Promise.withResolvers<void>());

vi.mock('@/components/app/invoices/templates/template-1', async () => {
  await template.promise;
  return { InvoiceTemplate1: () => <div data-test-print-template>Rendered invoice</div> };
});
vi.mock('@/components/app/current-user-role', () => ({ useCanEdit: () => false }));
vi.mock('@/components/app/invoices/payment-section', () => ({ PaymentSection: () => null }));
vi.mock('@/lib/actions/invoices/email-invoice', () => ({ emailInvoice: vi.fn() }));
vi.mock('@/lib/actions/invoices/send-payment-reminder', () => ({ sendPaymentReminder: vi.fn() }));
vi.mock('@/lib/actions/invoices/get-archived-pdf-url', () => ({ getArchivedPdfUrl: vi.fn() }));

const invoice = {
  id: 'fixture-invoice', invoice_number: 'INV-1', invoice_date: '2026-12-10', due_date: null,
  business_name: 'Fixture business', city: null, seller_gstin_snapshot: null, phone: null, bank_name: null,
  bank_account_number: null, bank_ifsc: null, invoice_terms: null, billing_name_snapshot: 'Fixture customer',
  billing_gstin_snapshot: null, billing_address_snapshot: null, place_of_supply_state_code: '27',
  lifecycle_status: 'finalized', payment_status: 'paid', lineItems: [],
  subtotal_paise: 10000, total_cgst_paise: 0, total_sgst_paise: 0,
  total_igst_paise: 0, total_tax_paise: 0, grand_total_paise: 10000,
} as const;

it('only prints once automatically after the lazy print template mounts and then allows manual printing', async () => {
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '?print=true');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const renderedAtPrint: boolean[] = [];
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    renderedAtPrint.push(Boolean(host.querySelector('.print\\:block [data-test-print-template]')));
  });
  try {
    await act(async () => root.render(
      <StrictMode>
        <InvoiceDetail invoice={{ ...invoice, lineItems: [] }} businessStateCode="27" displayPrefs={DEFAULT_INVOICE_DISPLAY_PREFS} />
      </StrictMode>,
    ));
    const printButton = host.querySelector<HTMLButtonElement>('button[title="Print Invoice (System Dialog)"]')!;
    expect(print).not.toHaveBeenCalled();
    expect(printButton.disabled).toBe(true);
    await act(async () => printButton.click());
    expect(print).not.toHaveBeenCalled();

    await act(async () => {
      template.resolve();
      await vi.dynamicImportSettled();
    });
    expect(renderedAtPrint).toEqual([true]);
    expect(printButton.disabled).toBe(false);
    await act(async () => printButton.click());
    expect(renderedAtPrint).toEqual([true, true]);
  } finally {
    template.resolve();
    await act(async () => root.unmount());
    host.remove();
    print.mockRestore();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', previousUrl);
  }
});
