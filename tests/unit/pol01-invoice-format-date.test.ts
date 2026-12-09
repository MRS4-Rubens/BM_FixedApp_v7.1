import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-01: `formatDate` in `app/(app)/invoices/client.tsx` had `/^(d{4})-(d{2})-(d{2})$/` (matching literal `d`)
 * instead of `/^(\d{4})-(\d{2})-(\d{2})$/`, causing plain ISO calendar date strings to bypass the direct match.
 */
describe('POL-01: InvoiceList formatDate matches YYYY-MM-DD digit pattern', () => {
  const src = read('app/(app)/invoices/client.tsx');

  it('uses \\d digit escapes in the plain ISO date regex', () => {
    expect(src).toContain('/^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(dateInput)');
    expect(src).not.toContain('/^(d{4})-(d{2})-(d{2})$/');
  });
});
