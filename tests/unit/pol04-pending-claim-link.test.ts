import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-04: `PendingClaimScreen` linked to `/settings?tab=Billing & Usage` with unencoded spaces and `&`.
 * Using `/settings?tab=billing-usage` is URL-safe and matches `SettingsClient.resolveInitialTab`.
 */
describe('POL-04: PendingClaimScreen uses URL-safe /settings?tab=billing-usage link', () => {
  const src = read('app/(app)/checkout/checkout-form/pending-claim-screen.tsx');

  it('links to /settings?tab=billing-usage without unencoded spaces or &', () => {
    expect(src).toContain('href="/settings?tab=billing-usage"');
    expect(src).not.toContain('/settings?tab=Billing & Usage');
  });
});
