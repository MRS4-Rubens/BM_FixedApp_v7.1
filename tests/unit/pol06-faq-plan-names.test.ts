import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-06: `FaqSection` referenced the stale `"Essentials Pro"` plan name instead of the live `Essentials` and
 * `Professional` plans.
 */
describe('POL-06: FaqSection uses live Essentials and Professional plan names', () => {
  const src = read('components/landing/faq-section.tsx');

  it('does not contain stale Essentials Pro plan naming', () => {
    expect(src).not.toContain('Essentials Pro');
    expect(src).toContain('Essentials and Professional plans');
  });
});
