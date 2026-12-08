'use client';

import { useEffect, useRef, useState } from 'react';

export function usePaymentClipboard() {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyAttemptRef = useRef(0);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    copyAttemptRef.current++;
    if (copyTimeoutRef.current !== null) clearTimeout(copyTimeoutRef.current);
  }, []);

  const copyToClipboard = async (text: string, fieldKey: string) => {
    const attempt = ++copyAttemptRef.current;
    if (copyTimeoutRef.current !== null) {
      clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = null;
    }
    setCopiedField(null);
    setCopyError(null);

    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(text);
      if (attempt !== copyAttemptRef.current) return;
      setCopiedField(fieldKey);
      copyTimeoutRef.current = setTimeout(() => {
        setCopiedField(null);
        copyTimeoutRef.current = null;
      }, 2000);
    } catch {
      if (attempt === copyAttemptRef.current) {
        setCopyError('Could not copy automatically — please select and copy the details manually.');
      }
    }
  };

  return { copiedField, copyError, copyToClipboard };
}
