// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnsavedInvoiceDraft } from '@/components/app/invoices/invoice-form/use-unsaved-invoice-draft';
import { UserFeedbackForm } from '@/components/app/settings/user-feedback-form';
import { browserDraftKeys, clearBrowserDrafts, feedbackDraftKey, invoiceDraftPrefix } from '@/lib/browser/draft-storage';
import type { CustomerOption } from '@/lib/pickers/types';
import type { InvoiceDraftInput } from '@/lib/validations/invoice';

vi.mock('@/lib/actions/feedback/send-feedback', () => ({ sendFeedbackAction: vi.fn() }));

const businessId = 'dummy-business';
const defaultValues: InvoiceDraftInput = {
  billing_name: '',
  place_of_supply_state_code: '29',
  gst_rate_type: 'exclusive',
  line_items: [],
};

function InvoiceDraftFixture({ accountId }: { accountId: string }) {
  const methods = useForm<InvoiceDraftInput>({ defaultValues });
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  useUnsavedInvoiceDraft({
    enabled: true,
    accountId,
    businessId,
    methods,
    defaultValues,
    selectedCustomer: customer,
    setSelectedCustomer: setCustomer,
  });
  return <input id="invoice-customer" {...methods.register('billing_name')} />;
}

function seedDrafts(accountId: string, customer: string, title: string) {
  const time = Date.now() - 100;
  window.localStorage.setItem(`${invoiceDraftPrefix(accountId, businessId)}released`, JSON.stringify({
    savedAt: time,
    aliveAt: time,
    releasedAt: time,
    values: { ...defaultValues, billing_name: customer },
    customer: null,
  }));
  window.localStorage.setItem(feedbackDraftKey(accountId), JSON.stringify({ title, description: `${title} details` }));
}

describe('mounted browser draft forms', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function mountAccount(accountId: string) {
    act(() => root.render(
      <React.Fragment key={accountId}>
        <InvoiceDraftFixture accountId={accountId} />
        <UserFeedbackForm accountId={accountId} />
      </React.Fragment>,
    ));
  }

  function input(id: string) {
    const element = container.querySelector<HTMLInputElement>(`input#${id}`);
    if (!element) throw new Error(`Missing input ${id}`);
    return element;
  }

  function expectDrafts(customer: string, title: string) {
    expect(input('invoice-customer').value).toBe(customer);
    expect(input('feedback-title').value).toBe(title);
    expect(container.querySelector<HTMLTextAreaElement>('#feedback-description')?.value)
      .toBe(title ? `${title} details` : '');
  }

  it('restores only the current account’s invoice and feedback after an account switch', () => {
    seedDrafts('account-a', 'Customer A', 'Feedback A');
    seedDrafts('account-b', 'Customer B', 'Feedback B');
    mountAccount('account-a');
    act(() => vi.advanceTimersByTime(0));
    expectDrafts('Customer A', 'Feedback A');

    mountAccount('account-b');
    expectDrafts('', '');
    act(() => vi.advanceTimersByTime(0));
    expectDrafts('Customer B', 'Feedback B');
  });

  it('cancels a scheduled restore when the account signs out before the forms populate', () => {
    seedDrafts('account-a', 'Customer A', 'Feedback A');
    mountAccount('account-a');
    act(() => clearBrowserDrafts());
    act(() => vi.advanceTimersByTime(1_000));
    expectDrafts('', '');
    expect(browserDraftKeys(invoiceDraftPrefix('account-a', businessId))).toEqual([]);
    expect(window.localStorage.getItem(feedbackDraftKey('account-a'))).toBeNull();
  });

  it('clears visible drafts and cancels a pending invoice save on sign-out', () => {
    seedDrafts('account-a', 'Customer A', 'Feedback A');
    mountAccount('account-a');
    act(() => vi.advanceTimersByTime(0));
    expectDrafts('Customer A', 'Feedback A');

    act(() => vi.advanceTimersByTime(800));
    const timersBeforeEdit = vi.getTimerCount();
    act(() => {
      const customerInput = input('invoice-customer');
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (!value?.set) throw new Error('Input value setter is unavailable');
      value.set.call(customerInput, 'Unsaved edit');
      customerInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input('invoice-customer').value).toBe('Unsaved edit');
    expect(vi.getTimerCount()).toBe(timersBeforeEdit + 1);

    act(() => clearBrowserDrafts());
    act(() => vi.advanceTimersByTime(1_000));
    expectDrafts('', '');
    expect(browserDraftKeys(invoiceDraftPrefix('account-a', businessId))).toEqual([]);
    expect(window.localStorage.getItem(feedbackDraftKey('account-a'))).toBeNull();
  });
});
