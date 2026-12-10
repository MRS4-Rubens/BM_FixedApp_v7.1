import { redirect } from 'next/navigation';
import { getInvoicesTabCount, listInvoices, type InvoiceListItem } from '@/lib/actions/invoices/list-invoices';
import { getCreditNotesTabCount, listCreditNotes, type CreditNoteListItem } from '@/lib/actions/credit-notes/list-credit-notes';
import type { Page } from '@/lib/pagination/keyset';
import { InvoicesClient } from './client';
import { getCurrentAppUser } from '@/lib/auth/session';
import { getCurrentBusiness } from '@/lib/auth/current-business';
import { parseInvoiceListParams, type RawSearchParams } from '@/lib/invoices/list-params';
import { buildListHref } from '@/lib/pagination/url';

function emptyTabPage<T>(totalCount: number): Page<T> {
  return {
    items: [],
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
    total: totalCount,
    totalCount,
  };
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams?: Promise<RawSearchParams>;
}) {
  const appUser = await getCurrentAppUser();
  if (!appUser?.business_id) {
    redirect('/settings');
  }

  const rawParams = searchParams ? await searchParams : {};
  const params = parseInvoiceListParams(rawParams);

  const business = await getCurrentBusiness();
  const businessStateCode = business?.state_code || '';

  const isActiveInvoices = params.tab === 'invoices';

  let invoicesPageData: Page<InvoiceListItem>;
  let cnPageData: Page<CreditNoteListItem>;

  if (isActiveInvoices) {
    const [invoicesResult, cnCountResult] = await Promise.all([
      listInvoices({
        q: params.q ?? undefined,
        month: params.month,
        year: params.year,
        status: params.status,
        limit: params.size,
        after: params.after,
        before: params.before,
      }),
      getCreditNotesTabCount({
        month: params.month,
        year: params.year,
      }),
    ]);

    if (!invoicesResult.success) {
      if (invoicesResult.error.code === 'UNAUTHORIZED') {
        redirect('/login');
      }
      return <div className="p-4 text-destructive">Failed to load invoices.</div>;
    }

    if (!cnCountResult.success) {
      if (cnCountResult.error.code === 'UNAUTHORIZED') {
        redirect('/login');
      }
      return <div className="p-4 text-destructive">Failed to load credit notes.</div>;
    }

    invoicesPageData = invoicesResult.data;
    cnPageData = emptyTabPage<CreditNoteListItem>(cnCountResult.data);
  } else {
    const [invoicesCountResult, cnResult] = await Promise.all([
      getInvoicesTabCount({
        month: params.month,
        year: params.year,
      }),
      listCreditNotes({
        q: params.q ?? undefined,
        month: params.month,
        year: params.year,
        limit: params.size,
        after: params.after,
        before: params.before,
      }),
    ]);

    if (!invoicesCountResult.success) {
      if (invoicesCountResult.error.code === 'UNAUTHORIZED') {
        redirect('/login');
      }
      return <div className="p-4 text-destructive">Failed to load invoices.</div>;
    }

    if (!cnResult.success) {
      if (cnResult.error.code === 'UNAUTHORIZED') {
        redirect('/login');
      }
      return <div className="p-4 text-destructive">Failed to load credit notes.</div>;
    }

    invoicesPageData = emptyTabPage<InvoiceListItem>(invoicesCountResult.data);
    cnPageData = cnResult.data;
  }

  const activePageInfo = isActiveInvoices
    ? invoicesPageData.pageInfo
    : cnPageData.pageInfo;

  const baseFilterParams = {
    tab: params.tab,
    q: params.q || undefined,
    status: isActiveInvoices && params.status !== 'all' ? params.status : undefined,
    month: params.month,
    year: params.year,
  };

  const previousHref =
    activePageInfo.hasPreviousPage && activePageInfo.startCursor
      ? buildListHref('/invoices', { ...baseFilterParams, before: activePageInfo.startCursor })
      : null;

  const nextHref =
    activePageInfo.hasNextPage && activePageInfo.endCursor
      ? buildListHref('/invoices', { ...baseFilterParams, after: activePageInfo.endCursor })
      : null;

  return (
    <InvoicesClient
      invoicesPage={invoicesPageData}
      creditNotesPage={cnPageData}
      businessStateCode={businessStateCode}
      activeTab={params.tab}
      previousHref={previousHref}
      nextHref={nextHref}
      currentParams={params}
    />
  );
}
