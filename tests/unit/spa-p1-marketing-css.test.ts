import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

describe('SPA-P1: marketing CSS split and dead rule pruning', () => {
  const globalsCss = readSrc('app/globals.css');
  const marketingCss = readSrc('app/(marketing)/marketing.css');
  const marketingLayout = readSrc('app/(marketing)/layout.tsx');

  it.each([
    '.marquee-track',
    '.orb-1',
    '.orb-2',
    '.orb-3',
    '.orb-4',
    '.bento-card',
    '.animated-border',
    '.float-slow',
    '.float-delayed',
    '.sparkline',
    '.gradient-text',
    '.glow-btn',
    '.glass',
    '.glass-dark',
    '.pulse-ring',
    '.reveal',
  ])('removes dead or marketing-only selector %s from app/globals.css', (selector) => {
    expect(globalsCss).not.toContain(selector);
  });

  it('preserves app-used utilities in app/globals.css', () => {
    expect(globalsCss).toContain('.card-hover');
    expect(globalsCss).toContain('.animate-shake');
    expect(globalsCss).toContain('.animate-fadeIn');
    expect(globalsCss).toContain('prefers-reduced-motion: reduce');
  });

  it('defines active marketing-only rules in app/(marketing)/marketing.css and imports it in layout', () => {
    expect(marketingCss).toContain('.orb');
    expect(marketingCss).toContain('.orb-3');
    expect(marketingCss).toContain('.reveal');
    expect(marketingCss).toContain('.reveal.in');
    expect(marketingLayout).toContain("import './marketing.css'");
  });
});
