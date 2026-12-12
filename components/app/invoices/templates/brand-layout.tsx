'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { observeInvoiceBrand } from '@/lib/invoices/brand-layout';

export function InvoiceBrandLayout({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!ref.current) return;
    const observers = Array.from(ref.current.querySelectorAll<HTMLElement>('[data-invoice-brand]'), observeInvoiceBrand);
    return () => {
      for (const stop of observers) stop();
    };
  }, [children]);

  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}
