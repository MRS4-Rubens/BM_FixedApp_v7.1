import type { AnchorHTMLAttributes } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AccountMenuBody } from '@/components/app/app-sidebar/account-menu';

const navigation = vi.hoisted(() => ({ pathname: '/dashboard' }));

vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));
vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} data-client-link="" />,
}));

function renderMenu(pathname: string, role?: string) {
  navigation.pathname = pathname;
  return renderToStaticMarkup(
    <AccountMenuBody
      user={role ? { name: 'Fixture', initials: 'F', role } : undefined}
      display={{ pill: { kind: 'role' }, upgrade: { kind: 'hidden' }, statusTag: null }}
      onNavigate={() => {}}
      onSignOut={() => {}}
    />,
  );
}

function billingAnchor(markup: string) {
  return markup.match(/<a\b[^>]*href="\/settings\?tab=billing-usage"[^>]*>/)?.[0];
}

describe('BUG-05: Billing & Plan account shortcut', () => {
  it('navigates directly to the Billing & Usage tab from other pages', () => {
    const markup = renderMenu('/dashboard', 'owner');
    expect(markup).toContain('Billing &amp; Plan');
    expect(billingAnchor(markup)).toContain('data-client-link');
  });

  it('loads Settings afresh when the owner opens Billing from inside Settings', () => {
    const link = billingAnchor(renderMenu('/settings', 'owner'));
    expect(link).toBeDefined();
    expect(link).not.toContain('data-client-link');
  });

  it.each(['staff', 'accountant', undefined, 'unknown'])('hides Billing & Plan for %s', (role) => {
    const markup = renderMenu('/settings', role);
    expect(markup).not.toContain('Billing &amp; Plan');
    expect(markup).toContain('Account Settings');
    expect(markup).toContain('Sign Out');
  });
});
