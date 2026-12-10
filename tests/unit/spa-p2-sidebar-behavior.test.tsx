// @vitest-environment jsdom
import { act, type AnchorHTMLAttributes } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AppSidebar } from '@/components/app/app-sidebar';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
vi.mock('next/link', () => ({
  default: ({ prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) =>
    <a {...props} data-prefetch={prefetch === undefined ? undefined : String(prefetch)} />,
}));
vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/lib/auth/client', () => ({ authClient: { signOut: mocks.signOut } }));

it('keeps the collapsed avatar alone in the flex row and preserves navigation and account actions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  mocks.signOut.mockResolvedValue({ data: { success: true } });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const profile = () => host.querySelector<HTMLButtonElement>('button[aria-label="User profile and menu"]')!;
  const label = () => [...profile().children].find((child) => child.textContent?.includes('Fixture Owner'))!;
  const toggle = (collapsed: boolean) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${collapsed ? 'Expand' : 'Collapse'} sidebar"]`)!;
  const billingLink = () => host.querySelector<HTMLAnchorElement>('a[href="/settings?tab=billing-usage"]');

  try {
    await act(async () => root.render(<AppSidebar user={{ name: 'Fixture Owner', role: 'owner', initials: 'FO' }} />));
    expect(toggle(false).getAttribute('aria-expanded')).toBe('true');
    expect.soft(label().classList.contains('max-w-36')).toBe(true);
    const nav = host.querySelector('nav')!;
    const dashboard = nav.querySelector('a[href="/dashboard"]')!;
    expect(dashboard.textContent).toBe('Dashboard');
    expect(dashboard.classList.contains('font-bold')).toBe(true);

    await act(async () => toggle(false).click());
    expect(toggle(true).getAttribute('aria-expanded')).toBe('false');
    expect(document.cookie).toContain('sidebar:collapsed=true');
    expect(label().classList.contains('w-0')).toBe(true);
    expect(label().classList.contains('flex-none')).toBe(true);
    expect(label().classList.contains('flex-1')).toBe(false);
    expect(label().getAttribute('aria-hidden')).toBe('true');
    expect(nav.querySelector('a[href="/dashboard"]')).not.toBeNull();

    await act(async () => profile().click());
    expect(profile().getAttribute('aria-expanded')).toBe('true');
    expect(billingLink()?.textContent).toContain('Billing & Plan');
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(profile().getAttribute('aria-expanded')).toBe('false');

    await act(async () => toggle(true).click());
    expect(document.cookie).toContain('sidebar:collapsed=false');
    expect(label().classList.contains('flex-1')).toBe(true);
    expect(label().getAttribute('aria-hidden')).toBeNull();
    await act(async () => profile().click());
    const signOut = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Sign Out')!;
    await act(async () => signOut.click());
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/login');
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    document.cookie = 'sidebar:collapsed=; path=/; max-age=0';
    vi.unstubAllGlobals();
  }
});
