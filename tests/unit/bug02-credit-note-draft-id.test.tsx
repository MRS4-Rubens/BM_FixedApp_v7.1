// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreditNoteForm } from '@/components/app/credit-notes/credit-note-form';
import { finalizeCreditNote } from '@/lib/actions/credit-notes/finalize-credit-note';
import { saveCreditNoteDraft } from '@/lib/actions/credit-notes/save-credit-note-draft';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/app/current-user-role', () => ({
  useIsOwner: () => true,
  useCanEdit: () => true,
}));
vi.mock('@/lib/actions/credit-notes/finalize-credit-note', () => ({ finalizeCreditNote: vi.fn() }));
vi.mock('@/lib/actions/credit-notes/delete-credit-note-draft', () => ({ deleteCreditNoteDraft: vi.fn() }));
vi.mock('@/lib/actions/credit-notes/save-credit-note-draft', () => ({ saveCreditNoteDraft: vi.fn() }));

const savedId = 'saved-draft';
const finalizationError = {
  success: false, error: { code: 'TEST_FAILURE', message: 'Finalization failed' },
} as const;
const noCredit = { quantityMilli: 0, discountPaise: 0, taxableValuePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };

describe('credit-note draft retry', () => {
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

  async function openForm(existingCreditNoteId?: string) {
    await act(async () => root.render(
      <CreditNoteForm
        originalInvoice={{
          id: 'original-invoice', invoice_number: 'INV-1', invoice_date: null, customer_name: 'Customer',
          recipient_gstin: null, place_of_supply_state_code: '27', supplier_state_code: '27',
          gst_rate_type: 'exclusive', grand_total_paise: 10000,
        }}
        invoiceExactTotalPaise={10000}
        business={{ id: 'business', legal_name: 'Test business', gstin: '', state_code: '27' }}
        existingCreditNoteId={existingCreditNoteId}
        initialLineStates={[{
          original: {
            ...noCredit, quantityMilli: 1000, taxableValuePaise: 10000, originalLineItemId: 'line',
            productId: null, description: 'Widget', hsnSacCode: '', unitOfMeasurement: 'NOS',
            unitPricePaise: 10000, taxRatePercentage: '0', sortOrder: 0,
          },
          credited: noCredit,
        }]}
      />,
    ));
    const checkbox = container.querySelector<HTMLInputElement>('[aria-label="Credit Widget"]');
    expect(checkbox).not.toBeNull();
    await act(async () => checkbox!.click());
  }

  async function click(label: string) {
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === label);
    expect(button?.disabled).toBe(false);
    await act(async () => button!.click());
  }

  it.each(['Finalize & Issue', 'Save as Draft'])('reuses the saved draft when retrying %s', async retry => {
    // The mock database returns a fresh ID for each create and the same ID for updates.
    let created = 0;
    vi.mocked(saveCreditNoteDraft).mockImplementation(async input => {
      const { id } = input as { id?: string };
      if (id) return { success: true, data: { id } };
      created++;
      return { success: true, data: { id: created === 1 ? savedId : 'duplicate-draft' } };
    });
    vi.mocked(finalizeCreditNote).mockResolvedValueOnce(finalizationError)
      .mockResolvedValue({ success: true, data: { id: savedId, creditNoteNumber: 'CN-1' } });
    await openForm();
    await click('Finalize & Issue');
    expect(container.textContent).toContain('Finalization failed');
    expect(push).not.toHaveBeenCalled();
    expect(finalizeCreditNote).toHaveBeenNthCalledWith(1, { id: savedId });

    await click(retry);

    expect(saveCreditNoteDraft).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: savedId }));
    expect(created).toBe(1);
    if (retry === 'Finalize & Issue') {
      expect(finalizeCreditNote).toHaveBeenNthCalledWith(2, { id: savedId });
      expect(push).toHaveBeenCalledWith('/credit-notes/saved-draft');
    } else {
      expect(finalizeCreditNote).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith('/invoices/original-invoice');
    }
  });

  it('updates a draft that was already open', async () => {
    vi.mocked(saveCreditNoteDraft).mockResolvedValue({ success: true, data: { id: savedId } });
    await openForm(savedId);
    await click('Save as Draft');
    expect(saveCreditNoteDraft).toHaveBeenCalledWith(expect.objectContaining({ id: savedId }));
  });
});
