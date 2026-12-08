// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutForm } from '@/app/(app)/checkout/checkout-form';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({ default:'a' }));
vi.mock('@/lib/actions/subscriptions/submit-payment-claim', () => ({ submitPaymentClaim: vi.fn() }));
vi.mock('@/app/(app)/checkout/checkout-form/plan-picker-card', () => ({ PlanPickerCard: () => null }));
vi.mock('@/app/(app)/checkout/checkout-form/order-summary-card', () => ({ OrderSummaryCard: () => null }));
const fallback = 'Could not copy automatically';
const upiPayment = {
  amountPaise: 10000,
  uri: 'upi://pay?pa=fixture%40upi',
  qrDataUrl: 'data:image/png;base64,',
};

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
  void promise.catch(() => undefined);
  return { promise, resolve, reject };
}

describe('checkout clipboard feedback', () => {
  let container: HTMLDivElement;
  let root: Root;
  let mounted: boolean;
  let originalClipboard: PropertyDescriptor | undefined;

  function setClipboard(writeText?: (text: string) => Promise<void>) {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: writeText ? { writeText } : undefined,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    mounted = true;
    act(() => root.render(<CheckoutForm
      business={{ id:'fixture', legal_name:'Fixture business', subscription_plan:'free',
        subscription_status:'expired', subscription_ends_at:null }}
      pendingRequest={null} initialPlan="professional" initialCycle="monthly"
      upiConfig={{upiId:'fixture@upi',upiName:'Fixture',bankName:'Fixture bank',
        accName:'Fixture',accNo:'00001234',ifsc:'TEST0000001'}}
      upiPayments={{
        'essentials:monthly': upiPayment, 'essentials:yearly': upiPayment,
        'professional:monthly': upiPayment, 'professional:yearly': upiPayment,
      }}
    />));
  });

  afterEach(() => {
    if (mounted) act(() => root.unmount());
    container.remove();
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function clickMode(name: string) {
    const button = [...container.querySelectorAll('button')].find(node => node.textContent?.startsWith(name));
    if (!button) throw new Error('Missing payment mode ' + name);
    act(() => button.click());
  }

  function copyButtons() {
    return [...container.querySelectorAll('button')].filter(b=> /^Cop(y|ied)$/.test(b.textContent?.trim() ?? ''));
  }

  async function copy(index=0) {
    const button=copyButtons()[index];
    if (!button) throw new Error('Missing Copy button');
    await act(async () => button.click());
  }

  it('waits for the clipboard before reporting a successful UPI copy', async () => {
    const pending = deferred();
    const write = vi.fn(() => pending.promise);
    setClipboard(write);
    clickMode('Direct UPI ID');
    await copy();
    const premature = copyButtons()[0].textContent?.trim();
    await act(async () => pending.resolve());
    expect(write).toHaveBeenCalledExactlyOnceWith('fixture@upi');
    expect(premature).toBe('Copy');
    expect(copyButtons()[0].textContent?.trim()).toBe('Copied');
    act(() => vi.advanceTimersByTime(2000));
    expect(copyButtons()[0].textContent?.trim()).toBe('Copy');
  });

  it('shows a copy-specific warning when the Clipboard API is absent', async () => {
    setClipboard();
    clickMode('Direct UPI ID');
    await copy();
    expect(container.querySelector('[role=alert]')?.textContent).toContain(fallback);
    expect(container.textContent).not.toContain('Submission Failed');
    expect(copyButtons()[0].textContent?.trim()).toBe('Copy');
  });

  it('clears the clipboard warning when retrying a denied write succeeds', async () => {
    const write = vi.fn()
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
      .mockResolvedValueOnce(undefined);
    setClipboard(write);
    clickMode('Direct UPI ID');
    await copy();
    expect(container.textContent).toContain(fallback);
    await copy();
    expect(copyButtons()[0].textContent?.trim()).toBe('Copied');
    expect(container.textContent).not.toContain(fallback);
  });

  it('keeps the newer bank-field success if an older write fails late', async () => {
    const older = deferred();
    const newer = deferred();
    const write = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    setClipboard(write);
    clickMode('Bank Transfer');
    await copy(0);
    await copy(1);
    await act(async () => newer.resolve());
    await act(async () => older.reject(new Error('Old permission failure')));
    expect(write.mock.calls).toEqual([['00001234'],['TEST0000001']]);
    expect(copyButtons().map(b=>b.textContent?.trim())).toEqual(['Copy','Copied']);
    expect(container.textContent).not.toContain(fallback);
  });

  it('preserves a separate screenshot error through failed and successful copies', async () => {
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(fileInput, 'files', { value: [{ size: 26 * 1024 * 1024 }] });
    act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
    expect(container.textContent).toContain('This image is too large');

    const write = vi.fn().mockRejectedValueOnce(new Error('Denied')).mockResolvedValueOnce(undefined);
    setClipboard(write);
    clickMode('Direct UPI ID');
    await copy();
    expect(container.textContent).toContain('This image is too large');
    expect(container.textContent).toContain(fallback);
    await copy();
    expect(container.textContent).toContain('This image is too large');
    expect(container.textContent).not.toContain(fallback);
  });

  it('does not schedule copy feedback when a late result arrives after unmount', async () => {
    const pending = deferred();
    setClipboard(() => pending.promise);
    clickMode('Direct UPI ID');
    await copy();
    act(() => root.unmount());
    mounted = false;
    const timers = vi.getTimerCount();
    await act(async () => pending.resolve());
    expect(vi.getTimerCount()).toBe(timers);
  });
});
