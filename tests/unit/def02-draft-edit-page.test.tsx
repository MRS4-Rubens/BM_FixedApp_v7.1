// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCreditNote: vi.fn(),
  getCurrentAppUser: vi.fn(),
  getCreditNoteFormData: vi.fn(),
  deleteCreditNoteDraft: vi.fn(),
  push: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mocks.push,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  notFound: mocks.notFound,
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href }, children),
}));

vi.mock('@/lib/actions/credit-notes/get-credit-note', () => ({
  getCreditNote: mocks.getCreditNote,
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentAppUser: mocks.getCurrentAppUser,
}));

vi.mock('@/lib/actions/credit-notes/get-credit-note-form-data', () => ({
  getCreditNoteFormData: mocks.getCreditNoteFormData,
}));

vi.mock('@/lib/actions/credit-notes/save-credit-note-draft', () => ({
  saveCreditNoteDraft: vi.fn(),
}));

vi.mock('@/lib/actions/credit-notes/finalize-credit-note', () => ({
  finalizeCreditNote: vi.fn(),
}));

vi.mock('@/lib/actions/credit-notes/delete-credit-note-draft', () => ({
  deleteCreditNoteDraft: mocks.deleteCreditNoteDraft,
}));

vi.mock('@/lib/actions/credit-notes/get-archived-credit-note-pdf-url', () => ({
  getArchivedCreditNotePdfUrl: vi.fn(),
}));

vi.mock('@/lib/actions/credit-notes/void-credit-note', () => ({
  voidCreditNote: vi.fn(),
}));

import CreditNoteDetailPage from '@/app/(app)/credit-notes/[id]/page';
import { CreditNoteForm } from '@/components/app/credit-notes/credit-note-form';

const BASE_CREDIT_NOTE = {
  id: 'cn-draft-1',
  business_id: 'biz-1',
  financial_year_id: 'fy-1',
  credit_note_number: 'DRAFT-CN-001',
  original_invoice_id: 'inv-1',
  lifecycle_status: 'draft' as const,
  reason: '02-post-sale-discount',
  issue_date: '2026-05-01',
  subtotal_paise: 10000,
  total_cgst_paise: 900,
  total_sgst_paise: 900,
  total_igst_paise: 0,
  total_tax_paise: 1800,
  grand_total_paise: 11800,
  originalInvoice: {
    id: 'inv-1',
    invoice_number: 'INV-2026-0001',
    invoice_date: '2026-04-15',
    billing_name_snapshot: 'Acme Buyer',
    billing_gstin_snapshot: '29ABCDE1234F1Z5',
    place_of_supply_state_code: '29',
    grand_total_paise: 59000,
  },
  business: {
    id: 'biz-1',
    legal_name: 'Seller Co',
    gstin: '29SELLER1234F1Z5',
    address_line1: '1 Seller St',
    city: 'Bengaluru',
    state_code: '29',
    pincode: '560001',
  },
  lineItems: [
    {
      id: 'cnli-1',
      credit_note_id: 'cn-draft-1',
      original_line_item_id: 'ili-1',
      description: 'Widget',
      hsn_sac_code: '8471',
      quantity: '2.000',
      unit_of_measurement: 'NOS',
      unit_price_paise: 5000,
      discount_paise: 0,
      taxable_value_paise: 10000,
      tax_rate_percentage: '18.00',
      cgst_amount_paise: 900,
      sgst_amount_paise: 900,
      igst_amount_paise: 0,
      line_total_paise: 11800,
    },
  ],
};

const BASE_FORM_DATA = {
  originalInvoice: {
    id: 'inv-1',
    invoice_number: 'INV-2026-0001',
    invoice_date: '2026-04-15',
    customer_name: 'Acme Buyer',
    recipient_gstin: '29ABCDE1234F1Z5',
    place_of_supply_state_code: '29',
    supplier_state_code: '29',
    gst_rate_type: 'exclusive' as const,
    grand_total_paise: 59000,
  },
  invoiceExactTotalPaise: 59000,
  business: {
    id: 'biz-1',
    legal_name: 'Seller Co',
    gstin: '29SELLER1234F1Z5',
    state_code: '29',
    quantity_decimals: 3 as const,
  },
  lineStates: [
    {
      original: {
        originalLineItemId: 'ili-1',
        productId: null,
        description: 'Widget',
        hsnSacCode: '8471',
        quantityMilli: 10000,
        unitOfMeasurement: 'NOS',
        unitPricePaise: 5000,
        discountPaise: 0,
        taxableValuePaise: 50000,
        cgstPaise: 4500,
        sgstPaise: 4500,
        igstPaise: 0,
        taxRatePercentage: '18.00',
        sortOrder: 0,
      },
      credited: {
        quantityMilli: 0,
        discountPaise: 0,
        taxableValuePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
      },
    },
  ],
  initialReason: '02-post-sale-discount' as const,
  initialLines: [{ originalLineItemId: 'ili-1', quantity: 2 }],
};

describe('DEF-02: /credit-notes/[id] draft editing route and CreditNoteForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders CreditNoteForm with Discard Draft and pre-selected quantity for an editable draft', async () => {
    mocks.getCreditNote.mockResolvedValue({ success: true, data: BASE_CREDIT_NOTE });
    mocks.getCurrentAppUser.mockResolvedValue({ id: 'u1', business_id: 'biz-1', role: 'owner' });
    mocks.getCreditNoteFormData.mockResolvedValue({ success: true, data: BASE_FORM_DATA });

    const element = await CreditNoteDetailPage({ params: Promise.resolve({ id: 'cn-draft-1' }) });
    const html = renderToStaticMarkup(element);

    expect(mocks.getCreditNoteFormData).toHaveBeenCalledWith({
      invoiceId: 'inv-1',
      creditNoteId: 'cn-draft-1',
    });
    expect(html).toContain('Save as Draft');
    expect(html).toContain('Finalize &amp; Issue');
    expect(html).toContain('Discard Draft');
    expect(html).toContain('value="2"');
    expect(html).not.toContain('Internal Notes / Remarks');
  });

  it('renders CreditNoteDetail instead of edit form for finalized credit notes', async () => {
    mocks.getCreditNote.mockResolvedValue({
      success: true,
      data: { ...BASE_CREDIT_NOTE, lifecycle_status: 'finalized', credit_note_number: 'CN-2026-0001' },
    });

    const element = await CreditNoteDetailPage({ params: Promise.resolve({ id: 'cn-final-1' }) });
    const html = renderToStaticMarkup(element);

    expect(mocks.getCreditNoteFormData).not.toHaveBeenCalled();
    expect(html).not.toContain('Save as Draft');
    expect(html).not.toContain('Discard Draft');
    expect(html).toContain('CN-2026-0001');
  });

  it('falls back to CreditNoteDetail for read-only roles (accountant) even on a draft', async () => {
    mocks.getCreditNote.mockResolvedValue({ success: true, data: BASE_CREDIT_NOTE });
    mocks.getCurrentAppUser.mockResolvedValue({ id: 'u2', business_id: 'biz-1', role: 'accountant' });

    const element = await CreditNoteDetailPage({ params: Promise.resolve({ id: 'cn-draft-1' }) });
    const html = renderToStaticMarkup(element);

    expect(mocks.getCreditNoteFormData).not.toHaveBeenCalled();
    expect(html).not.toContain('Save as Draft');
    expect(html).toContain('DRAFT-CN-001');
  });

  it('falls back to CreditNoteDetail when getCreditNoteFormData returns an error (e.g. past CGST deadline)', async () => {
    mocks.getCreditNote.mockResolvedValue({ success: true, data: BASE_CREDIT_NOTE });
    mocks.getCurrentAppUser.mockResolvedValue({ id: 'u1', business_id: 'biz-1', role: 'staff' });
    mocks.getCreditNoteFormData.mockResolvedValue({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Past CGST Section 34 deadline' },
    });

    const element = await CreditNoteDetailPage({ params: Promise.resolve({ id: 'cn-draft-1' }) });
    const html = renderToStaticMarkup(element);

    expect(html).not.toContain('Save as Draft');
    expect(html).toContain('DRAFT-CN-001');
  });

  it('starts a new draft with unchecked items and no discard or row-delete buttons', () => {
    const html = renderToStaticMarkup(
      React.createElement(CreditNoteForm, {
        originalInvoice: BASE_FORM_DATA.originalInvoice,
        invoiceExactTotalPaise: BASE_FORM_DATA.invoiceExactTotalPaise,
        business: BASE_FORM_DATA.business,
        initialLineStates: BASE_FORM_DATA.lineStates,
      }),
    );

    const host = document.createElement('div');
    host.innerHTML = html;
    const item = host.querySelector<HTMLInputElement>('tbody input[type="checkbox"]');
    expect(item?.checked).toBe(false);
    expect(host.querySelector('tbody button')).toBeNull();
    const buttons = [...host.querySelectorAll('button')];
    expect(buttons.find((button) => button.textContent === 'Save as Draft')?.disabled).toBe(true);
    expect(buttons.some((button) => button.textContent === 'Discard Draft')).toBe(false);
  });

  it('confirms discard and disables save and finalization while the request is pending', async () => {
    mocks.getCreditNote.mockResolvedValue({ success: true, data: BASE_CREDIT_NOTE });
    mocks.getCurrentAppUser.mockResolvedValue({ business_id: 'biz-1', role: 'owner' });
    mocks.getCreditNoteFormData.mockResolvedValue({ success: true, data: BASE_FORM_DATA });
    const deletion = Promise.withResolvers<{ success: true }>();
    mocks.deleteCreditNoteDraft.mockReturnValue(deletion.promise);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const button = (scope: ParentNode, label: string) =>
      [...scope.querySelectorAll('button')].find((element) => element.textContent?.trim() === label)!;

    try {
      const page = await CreditNoteDetailPage({ params: Promise.resolve({ id: 'cn-draft-1' }) });
      await act(async () => root.render(page));
      await act(async () => button(host, 'Discard Draft').click());
      const dialog = document.querySelector('[role="alertdialog"]')!;
      expect(dialog).not.toBeNull();
      expect(mocks.deleteCreditNoteDraft).not.toHaveBeenCalled();
      await act(async () => button(dialog, 'Discard Draft').click());
      expect(mocks.deleteCreditNoteDraft).toHaveBeenCalledExactlyOnceWith({ id: 'cn-draft-1' });
      expect(button(host, 'Save as Draft').disabled).toBe(true);
      expect(button(host, 'Finalize & Issue').disabled).toBe(true);
      await act(async () => deletion.resolve({ success: true }));
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/invoices/inv-1');
    } finally {
      await act(async () => {
        deletion.resolve({ success: true });
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
