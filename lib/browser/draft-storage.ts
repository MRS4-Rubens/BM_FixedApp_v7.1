const LEGACY_INVOICE_PREFIX = 'bizfolio:unsaved-invoice:v2:';
const LEGACY_FEEDBACK_KEY = 'bm_feedback_draft';
const INVOICE_PREFIX = 'bizfolio:unsaved-invoice:v3:';
const FEEDBACK_PREFIX = 'bizfolio:feedback-draft:v2:';
const SIGNOUT_KEY = 'bizfolio:unsaved-invoice-signout';
const CLEAR_EVENT = 'bizfolio:unsaved-invoice-clear';

export function invoiceDraftPrefix(accountId: string, businessId: string): string {
  return `${INVOICE_PREFIX}${encodeURIComponent(accountId)}:${encodeURIComponent(businessId)}:`;
}

export function feedbackDraftKey(accountId: string): string {
  return `${FEEDBACK_PREFIX}${encodeURIComponent(accountId)}`;
}

export function readBrowserDraft(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function removeBrowserDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Browsers can disable storage.
  }
}

export function browserDraftKeys(prefix: string): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch {
    // Browsers can disable storage.
  }
  return keys;
}

export function removeLegacyBrowserDrafts(): void {
  removeBrowserDraft(LEGACY_FEEDBACK_KEY);
  browserDraftKeys(LEGACY_INVOICE_PREFIX).forEach(removeBrowserDraft);
}

/** Call after successful sign-out. Invalidate open forms before deleting the cached copies. */
export function clearBrowserDrafts(): void {
  try {
    window.localStorage.setItem(SIGNOUT_KEY, String(Date.now()));
  } catch {
    // Same-tab listeners still work when storage is disabled.
  }
  window.dispatchEvent(new Event(CLEAR_EVENT));
  removeLegacyBrowserDrafts();
  browserDraftKeys(INVOICE_PREFIX).forEach(removeBrowserDraft);
  browserDraftKeys(FEEDBACK_PREFIX).forEach(removeBrowserDraft);
}

export function onBrowserDraftSignOut(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIGNOUT_KEY && event.newValue !== null) listener();
  };
  window.addEventListener(CLEAR_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CLEAR_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function signedOutSince(markerValue: string | null, formOpenedAt: number): boolean {
  const at = markerValue ? Number(markerValue) : NaN;
  return Number.isFinite(at) && at >= formOpenedAt;
}

export function browserDraftSignedOutSince(formOpenedAt: number): boolean {
  return signedOutSince(readBrowserDraft(SIGNOUT_KEY), formOpenedAt);
}

/** Check synchronously before writing: a different tab's storage event may still be pending. */
export function writeBrowserDraft(key: string, value: unknown, formOpenedAt: number): boolean {
  if (browserDraftSignedOutSince(formOpenedAt)) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Form editing still works when the browser blocks a write.
  }
  return true;
}
