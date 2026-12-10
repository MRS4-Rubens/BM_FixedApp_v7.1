'use client';

import Link from 'next/link';
import { ArrowDownRight, Download, Eye } from 'lucide-react';
import { EmptyState } from '@/components/app/empty-state';
import { PaginationControls } from '@/components/app/pagination-controls';
import { getArchivedCreditNotePdfUrl } from '@/lib/actions/credit-notes/get-archived-credit-note-pdf-url';
import type { CreditNoteListItem } from '@/lib/actions/credit-notes/list-credit-notes';
import { formatListDate, formatListINR, LIST_MONTHS } from '@/lib/invoices/list-format';
import type { Page } from '@/lib/pagination/keyset';
import { openSignedPdf } from '@/lib/pdf/open-signed-pdf';
import { cn } from '@/lib/utils';

export interface CreditNotesListProps {
  readonly creditNotesPage: Page<CreditNoteListItem>;
  readonly month: number;
  readonly year: number;
  readonly previousHref: string | null;
  readonly nextHref: string | null;
  readonly onError: (message: string | null) => void;
  readonly emptyDescription?: string;
}

export function CreditNotesList({
  creditNotesPage,
  month,
  year,
  previousHref,
  nextHref,
  onError,
  emptyDescription,
}: CreditNotesListProps) {
  const periodLabel = `${LIST_MONTHS[month - 1] ?? LIST_MONTHS[0]} ${year}`;

  const handleDownloadPdf = async (id: string) => {
    const res = await openSignedPdf(() => getArchivedCreditNotePdfUrl({ id }));
    if (!res.ok) {
      onError(res.message);
    } else {
      onError(null);
    }
  };

  return (
    <div>
      <p className="text-[13px] sm:text-sm text-muted-foreground px-1 mb-1.5 font-medium">
        Showing {creditNotesPage.items.length} of {creditNotesPage.totalCount} credit note
        {creditNotesPage.totalCount !== 1 ? 's' : ''} for{' '}
        <span className="font-semibold text-foreground">{periodLabel}</span>
      </p>

      {creditNotesPage.items.length === 0 ? (
        <EmptyState
          icon={<ArrowDownRight className="size-6 text-red-500" />}
          title="No credit notes found"
          description={
            emptyDescription ??
            `No credit notes issued for ${periodLabel}. To issue a credit note, open any finalized invoice and click 'Issue Credit Note'.`
          }
        />
      ) : (
        <>
          {/* Desktop / Tablet View: High-Density ERP Table (>= 768px) */}
          <div className="hidden md:block overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/20">
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-left">
                      Credit Note #
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-left">
                      Date
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-left">
                      Original Invoice
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-left">
                      Customer
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-left">
                      Reason
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-right">
                      Credit Amount
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-left">
                      Status
                    </th>
                    <th className="px-3.5 py-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider text-center">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {creditNotesPage.items.map((note) => {
                    const isFinalized = note.lifecycle_status === 'finalized';
                    const isVoided = note.status === 'voided';
                    return (
                      <tr
                        key={note.id}
                        className={cn(
                          'border-b border-border last:border-0 transition-colors',
                          isVoided ? 'bg-muted/30 opacity-75 hover:opacity-90' : 'hover:bg-muted/10',
                        )}
                      >
                        <td className="px-3.5 py-[3px]">
                          <Link href={`/credit-notes/${note.id}`} prefetch={false}>
                            <span
                              className={cn(
                                'inline-flex items-center rounded-md px-2 py-[1px] font-mono text-[14px] font-bold tracking-wide transition-all duration-200',
                                isVoided
                                  ? 'bg-slate-100 text-slate-500 line-through ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800'
                                  : 'bg-red-100/70 text-red-700 ring-1 ring-red-200 hover:bg-red-200/70',
                              )}
                            >
                              {note.credit_note_number}
                            </span>
                          </Link>
                        </td>
                        <td className="px-3.5 py-1 text-[13px] text-muted-foreground whitespace-nowrap font-medium">
                          {formatListDate(note.issue_date || note.created_at)}
                        </td>
                        <td className="px-3.5 py-1">
                          <Link
                            href={`/invoices/${note.original_invoice_id}`}
                            prefetch={false}
                            className="font-mono text-[13px] font-bold text-primary hover:underline"
                          >
                            {note.original_invoice_number}
                          </Link>
                        </td>
                        <td className="px-3.5 py-1">
                          <span className="text-[13px] font-semibold text-foreground truncate max-w-[170px] block">
                            {note.billing_name_snapshot || 'Cash Customer'}
                          </span>
                        </td>
                        <td className="px-3.5 py-1 text-[13px] text-muted-foreground">
                          {note.reason}
                          {isVoided && note.void_reason && (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold block text-[11px]">
                              Voided ({note.void_reason})
                            </span>
                          )}
                        </td>
                        <td
                          className={cn(
                            'px-3.5 py-1 text-right font-mono text-[13px] sm:text-[14px] font-bold',
                            isVoided ? 'line-through text-muted-foreground' : 'text-red-700 dark:text-red-400',
                          )}
                        >
                          -{formatListINR(note.grand_total_paise)}
                        </td>
                        <td className="px-3.5 py-1">
                          <span
                            className={cn(
                              'inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider shadow-2xs border leading-tight',
                              isVoided
                                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950 dark:text-rose-300'
                                : isFinalized
                                  ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950 dark:text-green-300'
                                  : 'bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-950 dark:text-yellow-300',
                            )}
                          >
                            {isVoided ? 'VOIDED' : isFinalized ? 'Finalized' : 'Draft'}
                          </span>
                        </td>
                        <td className="px-3.5 py-1">
                          <div className="flex items-center justify-center gap-1">
                            <Link
                              href={`/credit-notes/${note.id}`}
                              prefetch={false}
                              title="View Credit Note"
                              className="flex size-7.5 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-all hover:bg-accent hover:text-foreground shadow-sm"
                            >
                              <Eye className="size-3.5" />
                            </Link>
                            {isFinalized && (
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.preventDefault();
                                  await handleDownloadPdf(note.id);
                                }}
                                title="Download PDF"
                                className="flex size-7.5 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-all hover:bg-accent hover:text-foreground shadow-sm cursor-pointer"
                              >
                                <Download className="size-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile View: Touch-Friendly Card Stack (< 768px) */}
          <div className="md:hidden space-y-2.5">
            {creditNotesPage.items.map((note) => {
              const isFinalized = note.lifecycle_status === 'finalized';
              const isVoided = note.status === 'voided';

              return (
                <div
                  key={note.id}
                  className={cn(
                    'bg-card rounded-xl border border-border/80 p-3.5 shadow-2xs transition-all space-y-3',
                    isVoided && 'opacity-80 bg-muted/20',
                  )}
                >
                  {/* Top Row: CN # + Status Pill */}
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/credit-notes/${note.id}`} prefetch={false}>
                      <span
                        className={cn(
                          'inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[13.5px] font-bold tracking-wide transition-all',
                          isVoided
                            ? 'bg-slate-100 text-slate-500 line-through ring-1 ring-slate-200 dark:bg-slate-900'
                            : 'bg-red-100/70 text-red-700 ring-1 ring-red-200 hover:bg-red-200/70',
                        )}
                      >
                        {note.credit_note_number}
                      </span>
                    </Link>

                    <span
                      className={cn(
                        'inline-flex items-center rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider shadow-2xs border leading-tight',
                        isVoided
                          ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950 dark:text-rose-300'
                          : isFinalized
                            ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950 dark:text-green-300'
                            : 'bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-950 dark:text-yellow-300',
                      )}
                    >
                      {isVoided ? 'VOIDED' : isFinalized ? 'Finalized' : 'Draft'}
                    </span>
                  </div>

                  {/* Middle Details: Customer, Original Invoice & Credit Amount */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold text-foreground truncate">
                        {note.billing_name_snapshot || 'Cash Customer'}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5 text-xs">
                        <span className="text-muted-foreground">Against:</span>
                        <Link
                          href={`/invoices/${note.original_invoice_id}`}
                          prefetch={false}
                          className="font-mono font-bold text-primary hover:underline truncate"
                        >
                          {note.original_invoice_number}
                        </Link>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 line-clamp-1">{note.reason}</p>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                        Credit
                      </span>
                      <span
                        className={cn(
                          'font-mono text-[15px] font-extrabold',
                          isVoided ? 'line-through text-muted-foreground' : 'text-red-600 dark:text-red-400',
                        )}
                      >
                        -{formatListINR(note.grand_total_paise)}
                      </span>
                    </div>
                  </div>

                  {/* Bottom Action Row */}
                  <div className="pt-2 border-t border-border/50 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground font-medium">
                      {formatListDate(note.issue_date || note.created_at)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Link
                        href={`/credit-notes/${note.id}`}
                        prefetch={false}
                        className="flex items-center gap-1 py-1.5 px-3 rounded-lg border border-border bg-background text-foreground text-xs font-bold shadow-2xs hover:bg-accent transition-colors"
                      >
                        <Eye className="size-3.5 text-muted-foreground" />
                        <span>View</span>
                      </Link>
                      {isFinalized && (
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.preventDefault();
                            await handleDownloadPdf(note.id);
                          }}
                          className="flex items-center gap-1 py-1.5 px-3 rounded-lg border border-border bg-background text-foreground text-xs font-bold shadow-2xs hover:bg-accent transition-colors cursor-pointer"
                        >
                          <Download className="size-3.5 text-muted-foreground" />
                          <span>PDF</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <PaginationControls
            shown={creditNotesPage.items.length}
            total={creditNotesPage.totalCount}
            previousHref={previousHref}
            nextHref={nextHref}
            label="credit notes"
          />
        </>
      )}
    </div>
  );
}
