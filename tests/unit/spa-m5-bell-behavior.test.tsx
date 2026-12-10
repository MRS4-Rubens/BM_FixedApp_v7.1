// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { NotificationBell } from '@/components/app/notifications/notification-bell';
import { FOCUS_THROTTLE_MS } from '@/components/app/notifications/refresh-policy';

const navigation = vi.hoisted(() => ({ pathname: '/dashboard' }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/lib/actions/notifications/mark-notifications-read', () => ({ markNotificationsRead: vi.fn() }));

it('coalesces a queued navigation refresh with focus and still refreshes when the bell is opened', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const fetchList = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ items: [], unreadCount: 0 }),
  });
  vi.stubGlobal('fetch', fetchList);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const renderPath = async (pathname: string) => {
    navigation.pathname = pathname;
    await act(async () => root.render(<NotificationBell />));
  };
  const flush = async () => {
    await act(async () => vi.advanceTimersByTimeAsync(0));
  };

  try {
    await renderPath('/dashboard');
    await flush();
    expect(fetchList).toHaveBeenCalledTimes(1);

    for (const pathname of ['/customers', '/products', '/invoices']) {
      await renderPath(pathname);
      await flush();
    }
    const requestsAfterNavigation = fetchList.mock.calls.length;

    await act(async () => vi.advanceTimersByTimeAsync(FOCUS_THROTTLE_MS));
    await renderPath('/settings');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await flush();
    expect(fetchList).toHaveBeenCalledTimes(requestsAfterNavigation + 1);
    expect(requestsAfterNavigation).toBe(1);

    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Notifications"]');
    expect(button).not.toBeNull();
    await act(async () => button?.click());
    expect(fetchList).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
