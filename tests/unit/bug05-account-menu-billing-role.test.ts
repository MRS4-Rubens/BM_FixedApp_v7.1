import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * BUG-05: `SettingsClient` hides `Billing & Usage` for non-owners (`staff` and `accountant`). `account-menu.tsx` must
 * therefore gate the `Billing & Plan` link to `user?.role === 'owner'` and use the URL-safe `/settings?tab=billing-usage`
 * query parameter instead of unencoded spaces and `&`.
 */
describe('BUG-05: account-menu gates Billing & Plan to owner and uses URL-safe tab param', () => {
  const src = read('components/app/app-sidebar/account-menu.tsx');

  it('gates Billing & Plan link to owner role', () => {
    expect(src).toMatch(/user\?\.role === 'owner' && \(\s*<Link href="\/settings\?tab=billing-usage"/);
  });

  it('does not contain unencoded Billing & Usage query string', () => {
    expect(src).not.toContain('/settings?tab=Billing & Usage');
  });
});
