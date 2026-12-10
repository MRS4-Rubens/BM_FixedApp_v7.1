import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.resolve(ROOT, rel), 'utf8');

describe('SPA-M9: landing mobile GPU paint, timer cleanup, SVGs & font trim', () => {
  it('replaces .orb blur(80px) & floatOrb and removes permanent will-change on .card-hover', () => {
    const css = read('app/globals.css');
    const marketingCss = read('app/(marketing)/marketing.css');
    expect(css + marketingCss).not.toContain('blur(80px)');
    expect(css + marketingCss).not.toContain('floatOrb');
    expect(marketingCss).toMatch(/\.orb-3\s*\{[^}]*radial-gradient/);
    expect(css).toMatch(/\.card-hover\s*\{[^}]*\}/);
    expect(css).not.toMatch(/\.card-hover\s*\{[^}]*will-change/);
  });

  it('disables heavy backdrop-blur on mobile in SiteHeader and MarketingShellClient', () => {
    const header = read('components/site-header.tsx');
    expect(header).toContain('backdrop-blur-xl max-md:backdrop-blur-none');
    expect(header).toContain('backdrop-blur-2xl max-md:backdrop-blur-none');

    const shell = read('components/landing/marketing-shell-client.tsx');
    expect(shell).toContain('backdrop-blur-md max-md:backdrop-blur-none');
  });

  it('consolidates LiveDashboard intervals, uses useRef for activityIdCounter, cleans pulse timeouts, and checks reduced motion', () => {
    const src = read('components/landing/live-dashboard.tsx');
    expect(src).toContain('const activityIdCounter = useRef(5)');
    expect(src).not.toContain('setActivityIdCounter');
    expect(src).toContain('pulseTimeouts');
    expect(src).toContain('prefers-reduced-motion: reduce');
    expect(src.match(/setInterval\(/g)).toHaveLength(1);
  });

  it('keeps only the 5 referenced SVG symbols and retains Lora italic for existing typography', () => {
    const page = read('app/(marketing)/page.tsx');
    const symbolIds = [...page.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]);
    expect(symbolIds).toEqual(['check-circle', 'invoice', 'diamond', 'bell', 'thumbs-up']);

    const layout = read('app/layout.tsx');
    expect(layout).toContain("style: ['normal', 'italic']");
  });
});
