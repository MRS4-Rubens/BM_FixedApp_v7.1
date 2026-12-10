import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/auth/auth-modal-context', () => ({
  useAuthModal: () => ({
    isOpen: false,
    mode: 'login',
    openLogin: () => undefined,
    openSignup: () => undefined,
    closeModal: () => undefined,
  }),
  AuthModalProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import { HeroSection } from '@/components/landing/hero-section';
import { HowItWorks } from '@/components/landing/how-it-works';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.resolve(ROOT, rel), 'utf8');

describe('SPA-M8: landing server boundaries, lazy AuthModal & protected prefetch={false}', () => {
  it.each([
    'app/(marketing)/layout.tsx',
    'components/landing/hero-section.tsx',
    'components/landing/how-it-works.tsx',
    'components/site-footer.tsx',
  ])('keeps %s as a Server Component (no use client)', (relPath) => {
    const src = read(relPath);
    expect(src).not.toMatch(/['"]use client['"]/);
  });

  it('MarketingShellClient uses IntersectionObserver and loads AuthenticationModal on first open', () => {
    const src = read('components/landing/marketing-shell-client.tsx');
    expect(src).toContain('IntersectionObserver');
    expect(src).not.toContain("addEventListener('scroll'");
    expect(src).toContain("dynamic(");
    expect(src).toContain("import('@/components/auth/auth-modal')");
    expect(src).toContain('if (isOpen && !hasOpened) setHasOpened(true)');
    expect(src).toContain('{hasOpened && <LazyAuthenticationModal />}');
  });

  it('HeroSection and HowItWorks render statically with zero client flash', () => {
    const heroHtml = renderToStaticMarkup(<HeroSection />);
    expect(heroHtml).toContain('₹0');
    expect(heroHtml).toContain('36');
    expect(heroHtml).toContain('4');
    expect(heroHtml).toContain('Start free');

    const howHtml = renderToStaticMarkup(<HowItWorks />);
    expect(howHtml).toContain('Ready in four simple steps');
    expect(howHtml).toContain('Set up your business');
  });

  it('adds prefetch={false} on all 5 protected links in live-dashboard and site-footer', () => {
    const dash = read('components/landing/live-dashboard.tsx');
    expect(dash).toContain('<Link key={href} href={href} prefetch={false}');

    const footer = read('components/site-footer.tsx');
    expect(footer).toContain('<Link href="/dashboard" prefetch={false}');
    expect(footer).toContain('<Link href={SUPPORT_FORM_HREF} prefetch={false}');
  });
});
