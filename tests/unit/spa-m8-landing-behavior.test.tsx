// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthModalProvider } from '@/components/auth/auth-modal-context';
import { MarketingShellClient } from '@/components/landing/marketing-shell-client';
import { HowItWorks } from '@/components/landing/how-it-works';

const lazyAuth = vi.hoisted(() => ({ load: vi.fn(), finish: undefined as (() => Promise<void>) | undefined }));

vi.mock('next/dynamic', async () => {
  const { lazy, Suspense } = await import('react');
  return {
    default: (load: () => Promise<() => React.ReactNode>) => {
      const Lazy = lazy(() => {
        lazyAuth.load();
        const result = Promise.withResolvers<{ default: () => React.ReactNode }>();
        lazyAuth.finish = async () => result.resolve({ default: await load() });
        return result.promise;
      });
      return function DynamicComponent() {
        return <Suspense fallback={null}><Lazy /></Suspense>;
      };
    },
  };
});
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/app/(auth)/login/actions', () => ({ loginAction: vi.fn() }));
vi.mock('@/app/(auth)/signup/actions', () => ({ signupAction: vi.fn() }));
vi.mock('@/components/auth/verify-email-code-form', () => ({ VerifyEmailCodeForm: () => null }));
vi.mock('@/components/auth/login-challenge', () => ({ LoginChallenge: () => null }));

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

it('defers the auth modal, restores keyboard focus, and warms once across reopenings', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const fetchWarm = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchWarm);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const keyEscape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

  try {
    window.history.replaceState(null, '', '/?next=%2Finvoices');
    await act(async () => root.render(
      <AuthModalProvider><MarketingShellClient footer={null}><main>Fixture</main></MarketingShellClient></AuthModalProvider>,
    ));
    expect(lazyAuth.load).not.toHaveBeenCalled();
    expect(fetchWarm).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();

    const trigger = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Sign In')!;
    trigger.focus();
    await act(async () => trigger.click());
    expect(lazyAuth.load).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    await act(async () => { await lazyAuth.finish?.(); });
    expect(dialog()?.textContent).toContain('Welcome back!');
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(new URLSearchParams(window.location.search).get('auth')).toBe('login');

    await act(async () => { keyEscape(); });
    expect(dialog()).toBeNull();
    expect(new URLSearchParams(window.location.search).get('next')).toBe('/invoices');
    expect(new URLSearchParams(window.location.search).has('auth')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
    expect.soft(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());
    expect(dialog()?.textContent).toContain('Welcome back!');
    await act(async () => { keyEscape(); });
    expect(lazyAuth.load).toHaveBeenCalledTimes(1);
    expect(fetchWarm).toHaveBeenCalledExactlyOnceWith('/api/warm', expect.objectContaining({ method: 'POST' }));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('starts the four motion-safe pulses when the How It Works list enters view', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const observe = vi.fn();
  const disconnect = vi.fn();
  let onIntersection: IntersectionObserverCallback;
  class Observer {
    constructor(callback: IntersectionObserverCallback) { onIntersection = callback; }
    observe = observe;
    disconnect = disconnect;
  }
  vi.stubGlobal('IntersectionObserver', Observer);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<HowItWorks />));
    const list = host.querySelector('ol')!;
    expect(list.children).toHaveLength(4);
    expect(observe).toHaveBeenCalledExactlyOnceWith(list);
    expect(list.hasAttribute('data-pulse')).toBe(false);

    const intersect = (isIntersecting: boolean) => {
      onIntersection([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    };
    await act(async () => intersect(false));
    expect(list.hasAttribute('data-pulse')).toBe(false);
    await act(async () => intersect(true));
    expect(list.hasAttribute('data-pulse')).toBe(true);
    expect(disconnect).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
