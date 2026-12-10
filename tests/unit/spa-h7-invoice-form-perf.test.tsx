// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { useCustomerSearch } from '@/components/app/invoices/invoice-form/use-customer-search';
import { computeInvoiceTaxPreview } from '@/components/app/invoices/invoice-form/form-calculations';
import type { CustomerOption } from '@/lib/pickers/types';

const { searchCustomerOptionsMock } = vi.hoisted(() => ({
  searchCustomerOptionsMock: vi.fn(),
}));

vi.mock('@/lib/actions/customers/search-customer-options', () => ({
  searchCustomerOptions: searchCustomerOptionsMock,
}));

const sampleCustomer: CustomerOption = {
  id: 'cust-1',
  name: 'Acme Traders',
  gstin: '27ABCDE1234F1Z5',
  state_code: '27',
  address_line1: 'MG Road',
  address_line2: null,
  city: 'Pune',
  pincode: '411001',
  phone: '9876543210',
};

function CustomerSearchHarness({ initialCustomer }: { initialCustomer?: CustomerOption | null }) {
  const [billingName, setBillingName] = useState(initialCustomer?.name ?? '');
  const setValue = vi.fn((field: string, value: string) => {
    if (field === 'billing_name') setBillingName(value);
  });
  const hook = useCustomerSearch({
    billingNameVal: billingName,
    setValue: setValue as never,
    initialCustomer,
  });

  return (
    <div>
      <input
        data-testid="billing-name"
        value={billingName}
        onChange={(e) => hook.handleNameChange(e)}
      />
      <button type="button" onClick={() => hook.handleSelectCustomer(sampleCustomer)}>
        Pick Acme
      </button>
      <output>{hook.customerOptions.map((customer) => customer.name).join(', ')}</output>
    </div>
  );
}

describe('SPA-H7: InvoiceForm customer search & calculation optimizations', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.clearAllMocks();
    searchCustomerOptionsMock.mockResolvedValue({ success: true, data: [sampleCustomer] });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('skips searchCustomerOptions when initialCustomer matches billingNameVal and after selecting a customer', async () => {
    await act(async () => root.render(<CustomerSearchHarness initialCustomer={sampleCustomer} />));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(searchCustomerOptionsMock).not.toHaveBeenCalled();

    // Selecting a customer sets billing_name + selectedCustomer -> should NOT trigger search
    const pickBtn = container.querySelector('button')!;
    await act(async () => pickBtn.click());
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(searchCustomerOptionsMock).not.toHaveBeenCalled();
  });

  it('calls searchCustomerOptions when user types a new query', async () => {
    await act(async () => root.render(<CustomerSearchHarness />));
    const input = container.querySelector('input')!;

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Beta');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(searchCustomerOptionsMock).toHaveBeenCalledWith({ q: 'Beta' });
  });

  it('clears already displayed matches when a customer is selected', async () => {
    await act(async () => root.render(<CustomerSearchHarness />));
    const input = container.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Acme');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTime(300));
    expect(container.querySelector('output')?.textContent).toBe(sampleCustomer.name);

    await act(async () => container.querySelector('button')!.click());
    expect(container.querySelector('output')?.textContent).toBe('');
    expect(searchCustomerOptionsMock).toHaveBeenCalledTimes(1);
  });

  it('ignores a pending search result after a customer is selected', async () => {
    let finishSearch: (result: { success: true; data: CustomerOption[] }) => void = () => {};
    searchCustomerOptionsMock.mockImplementationOnce(() => new Promise((resolve) => {
      finishSearch = resolve;
    }));

    await act(async () => root.render(<CustomerSearchHarness initialCustomer={{ ...sampleCustomer, name: 'Beta' }} />));
    const input = container.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Earlier query');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTime(300));
    expect(searchCustomerOptionsMock).toHaveBeenCalledWith({ q: 'Earlier query' });

    await act(async () => container.querySelector('button')!.click());
    await act(async () => finishSearch({ success: true, data: [{ ...sampleCustomer, name: 'Stale result' }] }));
    await act(async () => vi.advanceTimersByTime(300));

    expect(input.value).toBe(sampleCustomer.name);
    expect(container.querySelector('output')!.textContent).toBe('');
    expect(searchCustomerOptionsMock).toHaveBeenCalledTimes(1);
  });

  it('computeInvoiceTaxPreview computes exact tax preview via taxRate Map lookup', () => {
    const res = computeInvoiceTaxPreview({
      lineItems: [
        {
          quantity: 2,
          unit_price: 100,
          discount: 0,
          tax_rate_id: 'tr-18',
        },
      ],
      taxRates: [
        { id: 'tr-5', label: 'GST 5%', rate_percentage: '5.00', is_active: true, effective_from: '2017-07-01', effective_to: null, created_at: new Date(), updated_at: new Date() },
        { id: 'tr-18', label: 'GST 18%', rate_percentage: '18.00', is_active: true, effective_from: '2017-07-01', effective_to: null, created_at: new Date(), updated_at: new Date() },
      ],
      sellerStateCode: '27',
      placeOfSupplyStateCode: '27',
      gstRateType: 'exclusive',
    });

    expect(res.totalTaxable).toBe(200);
    expect(res.totalCGST).toBe(18);
    expect(res.totalSGST).toBe(18);
    expect(res.grandTotal).toBe(236);
  });
});
