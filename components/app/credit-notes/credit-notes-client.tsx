'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ChevronDown, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CreditNotesList } from '@/components/app/credit-notes/credit-notes-list';
import type { CreditNoteListItem } from '@/lib/actions/credit-notes/list-credit-notes';
import { getListYears, LIST_MONTHS } from '@/lib/invoices/list-format';
import type { CreditNoteListParams } from '@/lib/invoices/list-params';
import { defaultListPeriod } from '@/lib/invoices/list-period';
import { DEFAULT_PAGE_SIZE, type Page } from '@/lib/pagination/keyset';
import { buildListHref } from '@/lib/pagination/url';

const YEARS = getListYears();

export interface CreditNotesClientProps {
  readonly creditNotesPage: Page<CreditNoteListItem>;
  readonly previousHref: string | null;
  readonly nextHref: string | null;
  readonly currentParams: CreditNoteListParams;
}

export function CreditNotesClient({
  creditNotesPage,
  previousHref,
  nextHref,
  currentParams,
}: CreditNotesClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [listError, setListError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pageSize = currentParams.size === DEFAULT_PAGE_SIZE ? undefined : currentParams.size;

  const [search, setSearch] = useState(currentParams.q ?? '');
  const [prevQ, setPrevQ] = useState(currentParams.q ?? '');
  if (prevQ !== (currentParams.q ?? '')) {
    setPrevQ(currentParams.q ?? '');
    setSearch(currentParams.q ?? '');
  }

  const [selectedMonth, setSelectedMonth] = useState(currentParams.month - 1);
  const [prevMonth, setPrevMonth] = useState(currentParams.month - 1);
  if (prevMonth !== currentParams.month - 1) {
    setPrevMonth(currentParams.month - 1);
    setSelectedMonth(currentParams.month - 1);
  }

  const [selectedYear, setSelectedYear] = useState(currentParams.year);
  const [prevYear, setPrevYear] = useState(currentParams.year);
  if (prevYear !== currentParams.year) {
    setPrevYear(currentParams.year);
    setSelectedYear(currentParams.year);
  }

  // Drop pending input when a different filter or page arrives from the URL.
  useEffect(() => () => clearTimeout(searchTimer.current), [
    currentParams.q, currentParams.month, currentParams.year, currentParams.size,
    currentParams.after, currentParams.before,
  ]);

  function handleSearchChange(value: string) {
    setSearch(value);
    clearTimeout(searchTimer.current);
    const trimmed = value.trim();
    if (trimmed === (currentParams.q ?? '')) {
      return;
    }

    searchTimer.current = setTimeout(() => {
      const targetHref = buildListHref('/credit-notes', {
        q: trimmed || undefined,
        month: currentParams.month,
        year: currentParams.year,
        size: pageSize,
      });

      startTransition(() => {
        router.replace(targetHref);
      });
    }, 300);

  }

  function handleApply() {
    clearTimeout(searchTimer.current);
    const targetHref = buildListHref('/credit-notes', {
      q: search.trim() || undefined,
      month: selectedMonth + 1,
      year: selectedYear,
      size: pageSize,
    });
    startTransition(() => {
      router.replace(targetHref);
    });
  }

  function handleClear() {
    clearTimeout(searchTimer.current);
    setSearch('');
    const defaults = defaultListPeriod();
    setSelectedMonth(defaults.month - 1);
    setSelectedYear(defaults.year);
    const targetHref = buildListHref('/credit-notes', { size: pageSize });
    startTransition(() => {
      router.replace(targetHref);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3 sm:gap-4">
        {/* Left Side: Heading & Tagline */}
        <div className="flex flex-col gap-0.5 sm:gap-1 shrink-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground font-heading uppercase">
            CREDIT NOTES
          </h1>
          <p className="text-xs sm:text-sm font-semibold text-muted-foreground leading-relaxed max-w-sm sm:max-w-md">
            GST credit notes issued against finalized tax invoices
          </p>
        </div>

        {/* Right Side: Filter and Action Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 bg-card p-2.5 sm:p-3 rounded-xl border border-border/70 shadow-xs flex-1 lg:max-w-4xl w-full">
          <div className="flex flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm w-full sm:max-w-xs focus-within:ring-2 focus-within:ring-indigo-500/20 focus-within:border-indigo-500 transition-all shadow-sm">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              aria-label="Search credit notes"
              placeholder="Search by CN #, invoice #, customer..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="flex-1 bg-transparent text-foreground placeholder:text-muted-foreground/60 focus:outline-none min-w-0"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative">
              <select
                aria-label="Filter by month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="w-full appearance-none rounded-lg border border-border bg-background pl-3 pr-8 h-9 text-[13px] sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer min-w-[96px] shadow-sm font-semibold hover:bg-accent/40 transition-colors"
              >
                {LIST_MONTHS.map((m, i) => (
                  <option key={m} value={i}>
                    {m}
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none size-4 text-muted-foreground" />
            </div>

            <div className="relative">
              <select
                aria-label="Filter by year"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="w-full appearance-none rounded-lg border border-border bg-background pl-3 pr-8 h-9 text-[13px] sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer min-w-[86px] shadow-sm font-semibold hover:bg-accent/40 transition-colors"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none size-4 text-muted-foreground" />
            </div>

            <Button
              onClick={handleApply}
              disabled={isPending}
              className="btn-shine-navy w-full sm:w-auto h-9 px-4 text-[13px] sm:text-sm font-bold shadow-sm bg-primary text-primary-foreground hover:bg-primary/90 transition-all cursor-pointer"
            >
              Apply
            </Button>
            <Button
              variant="outline"
              onClick={handleClear}
              disabled={isPending}
              className="w-full sm:w-auto h-9 px-4 text-[13px] sm:text-sm font-semibold shadow-sm hover:bg-accent cursor-pointer"
            >
              Clear
            </Button>
          </div>
        </div>
      </div>

      {listError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg bg-destructive/10 border border-destructive/20 p-4 text-sm text-destructive font-medium"
        >
          <AlertCircle className="size-5 shrink-0 mt-0.5" />
          <div className="flex-1">{listError}</div>
          <button
            type="button"
            onClick={() => setListError(null)}
            aria-label="Dismiss message"
            className="text-destructive/70 hover:text-destructive cursor-pointer"
          >
            <X className="size-4 text-red-500 dark:text-red-400" />
          </button>
        </div>
      )}

      <div className={isPending ? 'opacity-60 transition-opacity' : undefined}>
        <CreditNotesList
          creditNotesPage={creditNotesPage}
          month={currentParams.month}
          year={currentParams.year}
          previousHref={previousHref}
          nextHref={nextHref}
          onError={setListError}
        />
      </div>
    </div>
  );
}
