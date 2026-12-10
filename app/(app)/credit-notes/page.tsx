import { redirect } from 'next/navigation';
import { getCurrentAppUser } from '@/lib/auth/session';
import { listCreditNotes } from '@/lib/actions/credit-notes/list-credit-notes';
import { CreditNotesClient } from '@/components/app/credit-notes/credit-notes-client';
import { parseCreditNoteListParams, type RawSearchParams } from '@/lib/invoices/list-params';
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination/keyset';
import { buildListHref } from '@/lib/pagination/url';

export default async function CreditNotesListPage({
  searchParams,
}: {
  searchParams?: Promise<RawSearchParams>;
}) {
  const appUser = await getCurrentAppUser();
  if (!appUser) redirect('/login');
  if (!appUser.business_id) redirect('/settings');

  const rawParams = searchParams ? await searchParams : {};
  const params = parseCreditNoteListParams(rawParams);

  const result = await listCreditNotes({
    q: params.q ?? undefined,
    month: params.month,
    year: params.year,
    limit: params.size,
    after: params.after,
    before: params.before,
  });

  if (!result.success) {
    if (result.error.code === 'UNAUTHORIZED') {
      redirect('/login');
    }
    return <div className="p-4 text-destructive">Failed to load credit notes.</div>;
  }

  const page = result.data;

  const baseFilterParams = {
    q: params.q || undefined,
    month: params.month,
    year: params.year,
    size: params.size === DEFAULT_PAGE_SIZE ? undefined : params.size,
  };

  const previousHref =
    page.pageInfo.hasPreviousPage && page.pageInfo.startCursor
      ? buildListHref('/credit-notes', { ...baseFilterParams, before: page.pageInfo.startCursor })
      : null;

  const nextHref =
    page.pageInfo.hasNextPage && page.pageInfo.endCursor
      ? buildListHref('/credit-notes', { ...baseFilterParams, after: page.pageInfo.endCursor })
      : null;

  return (
    <CreditNotesClient
      creditNotesPage={page}
      previousHref={previousHref}
      nextHref={nextHref}
      currentParams={params}
    />
  );
}
