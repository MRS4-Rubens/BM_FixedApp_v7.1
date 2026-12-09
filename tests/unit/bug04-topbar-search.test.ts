import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/components/app/notifications/notification-bell', () => ({
  NotificationBell: () => null,
}));

import { resolveTopbarSearchHref, shouldShowTopbarSearch } from '@/components/app/app-topbar';
import { parseCreditNoteListParams, parseInvoiceListParams } from '@/lib/invoices/list-params';

describe('BUG-04: topbar search routes to the active module with ?q=', () => {
  it('routes /customers and subpaths to /customers', () => {
    expect(resolveTopbarSearchHref('/customers', ' Mehta ')).toBe('/customers?q=Mehta');
    expect(resolveTopbarSearchHref('/customers/123', '27AAA')).toBe('/customers?q=27AAA');
    expect(resolveTopbarSearchHref('/customers', '   ')).toBe('/customers');
  });

  it('routes /products and subpaths to /products', () => {
    expect(resolveTopbarSearchHref('/products', 'Consulting')).toBe('/products?q=Consulting');
    expect(resolveTopbarSearchHref('/products/new', '9983')).toBe('/products?q=9983');
    expect(resolveTopbarSearchHref('/products', '')).toBe('/products');
  });

  it('routes /credit-notes and subpaths to /invoices?tab=credit_notes', () => {
    expect(resolveTopbarSearchHref('/credit-notes', 'CN-001')).toBe('/invoices?tab=credit_notes&q=CN-001');
    expect(resolveTopbarSearchHref('/credit-notes/abc', 'Return')).toBe('/invoices?tab=credit_notes&q=Return');
    expect(resolveTopbarSearchHref('/credit-notes', '')).toBe('/invoices?tab=credit_notes');
  });

  it('searches and clears the query within the active credit notes tab', () => {
    expect(resolveTopbarSearchHref('/invoices', 'A&B + CN', 'credit_notes')).toBe(
      '/invoices?tab=credit_notes&q=A%26B%20%2B%20CN',
    );
    expect(resolveTopbarSearchHref('/invoices', '   ', 'credit_notes')).toBe('/invoices?tab=credit_notes');
    expect(resolveTopbarSearchHref('/invoices', 'INV-01', 'invoices')).toBe('/invoices?q=INV-01');
    expect(resolveTopbarSearchHref('/dashboard', 'INV-01', 'credit_notes')).toBe('/invoices?q=INV-01');
  });

  it('routes /invoices and non-list pages to /invoices', () => {
    expect(resolveTopbarSearchHref('/invoices', 'INV-01')).toBe('/invoices?q=INV-01');
    expect(resolveTopbarSearchHref('/invoices/123/credit-note/new', 'INV-01')).toBe('/invoices?q=INV-01');
    expect(resolveTopbarSearchHref('/dashboard', 'Acme')).toBe('/invoices?q=Acme');
    expect(resolveTopbarSearchHref('/reports', '')).toBe('/invoices');
  });

  it('omits topbar search on /admin and never routes /admin searches to /invoices', () => {
    expect(shouldShowTopbarSearch('/admin')).toBe(false);
    expect(shouldShowTopbarSearch('/admin/claims')).toBe(false);
    expect(shouldShowTopbarSearch('/invoices')).toBe(true);
    expect(shouldShowTopbarSearch('/dashboard')).toBe(true);
    expect(resolveTopbarSearchHref('/admin', 'Acme')).toBe('/admin');
    expect(resolveTopbarSearchHref('/admin/claims', 'UTR123')).toBe('/admin');
  });

  it('parseInvoiceListParams and parseCreditNoteListParams accept both q and search', () => {
    expect(parseInvoiceListParams({ q: 'INV-1' }).q).toBe('INV-1');
    expect(parseInvoiceListParams({ search: 'INV-2' }).q).toBe('INV-2');
    expect(parseCreditNoteListParams({ q: 'CN-1' }).q).toBe('CN-1');
    expect(parseCreditNoteListParams({ search: 'CN-2' }).q).toBe('CN-2');
  });
});
