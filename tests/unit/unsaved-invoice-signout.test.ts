import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  browserDraftKeys, clearBrowserDrafts, feedbackDraftKey, invoiceDraftPrefix, onBrowserDraftSignOut,
  readBrowserDraft, removeLegacyBrowserDrafts, signedOutSince, writeBrowserDraft,
} from '@/lib/browser/draft-storage';

// The 'storage' event that tells other tabs about a sign-out is delivered asynchronously, so a form in another tab
// may run its pending write first. That write checks the sign-out marker synchronously and must be refused.
describe('unsaved invoice copies after sign-out (cross-tab gate)', () => {
  const opened = 1_700_000_000_000;

  it('blocks a pending write from a form opened before the sign-out (write runs before the storage event)', () => {
    expect(signedOutSince(String(opened + 5_000), opened)).toBe(true);
    expect(signedOutSince(String(opened), opened)).toBe(true);
  });

  it('allows writes from a form opened after the sign-out (next sign-in in this browser)', () => {
    expect(signedOutSince(String(opened - 1), opened)).toBe(false);
  });

  it('allows writes when no sign-out happened or the marker is unreadable', () => {
    expect(signedOutSince(null, opened)).toBe(false);
    expect(signedOutSince('not-a-number', opened)).toBe(false);
  });
});

describe('browser drafts on a shared browser', () => {
  const data = new Map<string, string>();
  const invoiceA = `${invoiceDraftPrefix('account-a', 'same-business')}tab-a`;
  const invoiceB = `${invoiceDraftPrefix('account-b', 'same-business')}tab-b`;
  const feedbackA = feedbackDraftKey('account-a');
  const feedbackB = feedbackDraftKey('account-b');
  const legacyInvoice = 'bizfolio:unsaved-invoice:v2:same-business:old-tab';
  const legacyFeedback = 'bm_feedback_draft';
  const signOutMarker = 'bizfolio:unsaved-invoice-signout';

  beforeEach(() => {
    data.clear();
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      localStorage: {
        get length() { return data.size; },
        key: (index: number) => [...data.keys()][index] ?? null,
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => data.set(key, value),
        removeItem: (key: string) => data.delete(key),
      },
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('uses separate invoice and feedback drafts for two accounts in the same business', () => {
    expect(writeBrowserDraft(invoiceA, { title: 'Invoice A' }, 1)).toBe(true);
    expect(writeBrowserDraft(feedbackA, { title: 'Feedback A' }, 1)).toBe(true);
    expect(browserDraftKeys(invoiceDraftPrefix('account-b', 'same-business'))).toEqual([]);
    expect(readBrowserDraft(feedbackB)).toBeNull();

    writeBrowserDraft(invoiceB, { title: 'Invoice B' }, 1);
    writeBrowserDraft(feedbackB, { title: 'Feedback B' }, 1);
    expect(browserDraftKeys(invoiceDraftPrefix('account-a', 'same-business'))).toEqual([invoiceA]);
    expect(browserDraftKeys(invoiceDraftPrefix('account-b', 'same-business'))).toEqual([invoiceB]);
    expect(readBrowserDraft(feedbackA)).toBe('{"title":"Feedback A"}');
    expect(readBrowserDraft(feedbackB)).toBe('{"title":"Feedback B"}');
  });

  it('discards legacy keys without copying them or removing account drafts', () => {
    for (const key of [legacyInvoice, legacyFeedback, invoiceA, feedbackB, 'other-preference']) {
      data.set(key, 'dummy');
    }
    removeLegacyBrowserDrafts();
    expect([...data.keys()]).toEqual([invoiceA, feedbackB, 'other-preference']);
  });

  it('clears both kinds on sign-out and blocks delayed writes from old forms', () => {
    const openedAt = Date.now();
    for (const key of [invoiceA, invoiceB, feedbackA, feedbackB, legacyInvoice, legacyFeedback, 'other-preference']) {
      data.set(key, 'dummy');
    }
    const listener = vi.fn();
    const unsubscribe = onBrowserDraftSignOut(listener);
    clearBrowserDrafts();
    expect(listener).toHaveBeenCalledOnce();
    expect([...data.keys()]).toEqual(['other-preference', signOutMarker]);
    expect(writeBrowserDraft(invoiceA, { title: 'Late invoice' }, openedAt)).toBe(false);
    expect(writeBrowserDraft(feedbackA, { title: 'Late feedback' }, openedAt)).toBe(false);
    expect(writeBrowserDraft(invoiceB, { title: 'New sign-in' }, Number(data.get(signOutMarker)) + 1)).toBe(true);
    unsubscribe();
  });

  it('notifies a different tab when the sign-out marker is written', () => {
    const listener = vi.fn();
    const unsubscribe = onBrowserDraftSignOut(listener);
    window.dispatchEvent(Object.assign(new Event('storage'), { key: signOutMarker, newValue: '1234' }));
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
  });
});
