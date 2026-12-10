import { getIstDateParts } from '@/lib/invoices/ist-date';

export const LIST_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function getListYears(now: Date = new Date()): number[] {
  // BUG-03: IST year, so the server (UTC) and the browser agree around New Year's Eve.
  const currentYear = getIstDateParts(now).year;
  return [currentYear, currentYear - 1, currentYear - 2, currentYear - 3];
}

export function formatListINR(amountPaise: number): string {
  return (
    '₹' +
    (amountPaise / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/** "07 Nov 2026" in India time. Plain dates ("2026-11-07") are calendar dates and print as-is. */
export function formatListDate(dateInput: string | Date | null): string {
  if (!dateInput) return '—';
  const plain = typeof dateInput === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput) : null;
  const { year, month, day } = plain
    ? { year: Number(plain[1]), month: Number(plain[2]), day: Number(plain[3]) }
    : getIstDateParts(new Date(dateInput));
  return `${String(day).padStart(2, '0')} ${LIST_MONTHS[month - 1]} ${year}`;
}
