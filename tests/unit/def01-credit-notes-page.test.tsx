// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentAppUser: vi.fn(),
  listCreditNotes: vi.fn(),
  replace: vi.fn(),
  getArchivedCreditNotePdfUrl: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: mocks.replace,
    refresh: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  redirect: mocks.redirect,
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string;
    prefetch?: boolean;
    children: React.ReactNode;
    [key: string]: unknown;
  }) =>
    React.createElement(
      'a',
      { href, 'data-prefetch': prefetch === undefined ? 'default' : String(prefetch), ...rest },
      children,
    ),
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentAppUser: mocks.getCurrentAppUser,
}));

vi.mock('@/lib/actions/credit-notes/list-credit-notes', () => ({
  listCreditNotes: mocks.listCreditNotes,
}));

vi.mock('@/lib/actions/credit-notes/get-archived-credit-note-pdf-url', () => ({
  getArchivedCreditNotePdfUrl: mocks.getArchivedCreditNotePdfUrl,
}));

vi.mock('@/lib/actions/invoices/get-archived-pdf-url', () => ({
  getArchivedPdfUrl: vi.fn(),
}));

vi.mock('@/lib/actions/invoices/delete-invoice-draft', () => ({
  deleteInvoiceDraft: vi.fn(),
}));

vi.mock('@/components/app/current-user-role', () => ({
  useCanEdit: () => true,
}));

import CreditNotesListPage from '@/app/(app)/credit-notes/page';
import { InvoicesClient } from '@/app/(app)/invoices/client';
import { CreditNotesClient } from '@/components/app/credit-notes/credit-notes-client';
import type { CreditNoteListItem } from '@/lib/actions/credit-notes/list-credit-notes';
import type { Page } from '@/lib/pagination/keyset';

const SAMPLE_ITEMS: CreditNoteListItem[] = [
  {
    id: 'cn-final-1',
    credit_note_number: 'CN-2026-0001',
    credit_note_sequence: 1,
    reason: '01-sales-return',
    lifecycle_status: 'finalized',
    issue_date: '2026-11-05',
    subtotal_paise: 10000,
    total_tax_paise: 1800,
    grand_total_paise: 11800,
    created_at: new Date('2026-11-05T10:00:00Z'),
    status: 'active',
    voided_at: null,
    void_reason: null,
    void_notes: null,
    original_invoice_id: 'inv-1',
    original_invoice_number: 'INV-2026-0001',
    original_invoice_date: '2026-11-01',
    billing_name_snapshot: 'Acme Buyer',
    billing_gstin_snapshot: '29ABCDE1234F1Z5',
  },
  {
    id: 'cn-void-2',
    credit_note_number: 'CN-2026-0002',
    credit_note_sequence: 2,
    reason: '04-correction-in-invoice',
    lifecycle_status: 'finalized',
    issue_date: '2026-11-06',
    subtotal_paise: 5000,
    total_tax_paise: 900,
    grand_total_paise: 5900,
    created_at: new Date('2026-11-06T10:00:00Z'),
    status: 'voided',
    voided_at: new Date('2026-11-07T10:00:00Z'),
    void_reason: 'Duplicate entry',
    void_notes: null,
    original_invoice_id: 'inv-2',
    original_invoice_number: 'INV-2026-0002',
    original_invoice_date: '2026-11-02',
    billing_name_snapshot: 'Beta Buyer',
    billing_gstin_snapshot: null,
  },
  {
    id: 'cn-draft-3',
    credit_note_number: 'DRAFT-CN-003',
    credit_note_sequence: null,
    reason: '02-post-sale-discount',
    lifecycle_status: 'draft',
    issue_date: null,
    subtotal_paise: 2000,
    total_tax_paise: 0,
    grand_total_paise: 2000,
    created_at: new Date('2026-11-08T10:00:00Z'),
    status: 'active',
    voided_at: null,
    void_reason: null,
    void_notes: null,
    original_invoice_id: 'inv-3',
    original_invoice_number: 'INV-2026-0003',
    original_invoice_date: '2026-11-03',
    billing_name_snapshot: 'Gamma Buyer',
    billing_gstin_snapshot: null,
  },
];

const SAMPLE_PAGE: Page<CreditNoteListItem> = {
  items: SAMPLE_ITEMS,
  total: 3,
  totalCount: 3,
  pageInfo: {
    hasNext: true,
    hasPrevious: false,
    nextCursor: 'cursor-end',
    previousCursor: null,
    hasNextPage: true,
    hasPreviousPage: false,
    startCursor: 'cursor-start',
    endCursor: 'cursor-end',
  },
};

const EMPTY_PAGE: Page<CreditNoteListItem> = {
  items: [],
  total: 0,
  totalCount: 0,
  pageInfo: {
    hasNext: false,
    hasPrevious: false,
    nextCursor: null,
    previousCursor: null,
    hasNextPage: false,
    hasPreviousPage: false,
    startCursor: null,
    endCursor: null,
  },
};

describe('DEF-01: Standalone /credit-notes feature parity and shared CreditNotesList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders filter bar, status pills, void reason, PDF buttons, pagination, and prefetch={false} links', () => {
    const html = renderToStaticMarkup(
      React.createElement(CreditNotesClient, {
        creditNotesPage: SAMPLE_PAGE,
        previousHref: null,
        nextHref: '/credit-notes?month=11&year=2026&after=cursor-end',
        currentParams: { q: 'Acme', month: 11, year: 2026, size: 50 },
      }),
    );

    expect(html).toContain('CREDIT NOTES');
    expect(html).toContain('aria-label="Search credit notes"');
    expect(html).toContain('value="Acme"');
    expect(html).toContain('aria-label="Filter by month"');
    expect(html).toContain('aria-label="Filter by year"');
    expect(html).toContain('>Apply<');
    expect(html).toContain('>Clear<');

    expect(html).toContain('Showing 3 of 3 credit notes for');
    expect(html).toContain('Nov 2026');
    expect(html).toContain('Finalized');
    expect(html).toContain('VOIDED');
    expect(html).toContain('Draft');
    expect(html).toContain('Voided (Duplicate entry)');
    expect(html).toContain('title="Download PDF"');
    expect(html).toContain('data-prefetch="false"');
    expect(html).toContain('/credit-notes?month=11&amp;year=2026&amp;after=cursor-end');
  });

  it('renders EmptyState when no credit notes match', () => {
    const html = renderToStaticMarkup(
      React.createElement(CreditNotesClient, {
        creditNotesPage: EMPTY_PAGE,
        previousHref: null,
        nextHref: null,
        currentParams: { q: '', month: 11, year: 2026, size: 50 },
      }),
    );

    expect(html).toContain('No credit notes found');
    expect(html).toContain('No credit notes issued for Nov 2026');
  });

  it('server page forwards search/month/year/cursor params to listCreditNotes and renders CreditNotesClient', async () => {
    mocks.getCurrentAppUser.mockResolvedValue({
      id: 'user-1',
      business_id: 'biz-1',
      role: 'owner',
    });
    mocks.listCreditNotes.mockResolvedValue({ success: true, data: SAMPLE_PAGE });

    const element = await CreditNotesListPage({
      searchParams: Promise.resolve({ q: 'CN-2026', month: '11', year: '2026', size: '25' }),
    });
    const html = renderToStaticMarkup(element);

    expect(mocks.listCreditNotes).toHaveBeenCalledWith({
      q: 'CN-2026',
      month: 11,
      year: 2026,
      limit: 25,
      after: undefined,
      before: undefined,
    });
    expect(html).toContain('CN-2026-0001');
    expect(html).toContain('title="Download PDF"');
    const host = document.createElement('div');
    host.innerHTML = html;
    const nextPage = host.querySelector<HTMLAnchorElement>('a[aria-label="Next page"]');
    expect(nextPage?.getAttribute('href')).toBe('/credit-notes?after=cursor-end&month=11&q=CN-2026&size=25&year=2026');
  });

  it('keeps /invoices?tab=credit_notes rendering identically via shared CreditNotesList', () => {
    const html = renderToStaticMarkup(
      React.createElement(InvoicesClient, {
        invoicesPage: {
          items: [],
          total: 0,
          totalCount: 0,
          pageInfo: {
            hasNext: false,
            hasPrevious: false,
            nextCursor: null,
            previousCursor: null,
            hasNextPage: false,
            hasPreviousPage: false,
            startCursor: null,
            endCursor: null,
          },
        },
        creditNotesPage: SAMPLE_PAGE,
        businessStateCode: '29',
        activeTab: 'credit_notes',
        previousHref: null,
        nextHref: null,
        currentParams: {
          tab: 'credit_notes',
          q: '',
          status: 'all',
          month: 11,
          year: 2026,
          size: 50,
        },
      }),
    );

    expect(html).toContain('CN-2026-0001');
    expect(html).toContain('VOIDED');
    expect(html).toContain('title="Download PDF"');
  });
});

describe('Standalone credit note interactions', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderList(q = '') {
    await act(async () => root.render(
      <CreditNotesClient creditNotesPage={SAMPLE_PAGE} previousHref={null} nextHref={null}
        currentParams={{ q, month: 11, year: 2026, size: 50, after: 'cursor-start' }} />,
    ));
  }

  async function enterSearch(value: string) {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search credit notes"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function click(label: string) {
    const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;
    await act(async () => button.click());
  }

  it('debounces typing and searches without the previous page cursor', async () => {
    vi.useFakeTimers();
    await renderList();
    await enterSearch(' Acme ');
    await act(async () => { await vi.advanceTimersByTimeAsync(299); });
    expect(mocks.replace).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/credit-notes?month=11&q=Acme&year=2026');
  });

  it('applies the chosen period without a stale search resetting it', async () => {
    vi.useFakeTimers();
    await renderList();
    const month = host.querySelector<HTMLSelectElement>('select[aria-label="Filter by month"]')!;
    await act(async () => {
      month.value = '8';
      month.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await enterSearch('Acme');
    await click('Apply');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/credit-notes?month=9&q=Acme&year=2026');
  });

  it('clears a committed search and period without a second navigation to the old period', async () => {
    vi.useFakeTimers();
    await renderList('Previous');
    await enterSearch('Acme');
    await click('Clear');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/credit-notes');
  });

  it('opens the selected finalized note PDF and shows and dismisses an archival error', async () => {
    await renderList();
    const tab = { opener: window, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const url = 'https://storage.example.invalid/fixture.pdf';
    mocks.getArchivedCreditNotePdfUrl.mockResolvedValueOnce({ success: true, data: { url } })
      .mockResolvedValueOnce({ success: false, error: { message: 'PDF is still being archived' } });
    const pdf = host.querySelector<HTMLButtonElement>('button[title="Download PDF"]')!;
    await act(async () => pdf.click());
    expect(mocks.getArchivedCreditNotePdfUrl).toHaveBeenCalledExactlyOnceWith({ id: 'cn-final-1' });
    expect(tab.location.href).toBe(url);
    await act(async () => pdf.click());
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('PDF is still being archived');
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Dismiss message"]')!.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});
