import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

describe('SPA-P2: static asset Cache-Control headers & compositor-friendly sidebar transitions', () => {
  it('adds 24h + stale-while-revalidate Cache-Control headers for static branding and icons while keeping security headers', async () => {
    expect(typeof nextConfig.headers).toBe('function');
    const rules = await nextConfig.headers!();

    // Existing catch-all security header rule remains present
    const catchAllRule = rules.find((r) => r.source === '/:path*');
    expect(catchAllRule).toBeDefined();

    const expectedSources = [
      '/branding/:path*',
      '/icon.svg',
      '/app-icon-192.png',
      '/app-icon-512.png',
      '/apple-icon.png',
      '/icon-dark-32x32.png',
      '/icon-light-32x32.png',
      '/favicon.ico',
    ];

    for (const source of expectedSources) {
      const rule = rules.find((r) => r.source === source);
      expect(rule, `missing Cache-Control rule for ${source}`).toBeDefined();
      expect(rule?.headers).toContainEqual({
        key: 'Cache-Control',
        value: 'public, max-age=86400, stale-while-revalidate=604800',
      });
    }
  });

  it('removes transition-all from desktop-sidebar.tsx and user-menu-popover.tsx', () => {
    const desktopSidebar = readSrc('components/app/app-sidebar/desktop-sidebar.tsx');
    const userMenuPopover = readSrc('components/app/app-sidebar/user-menu-popover.tsx');

    expect(desktopSidebar).not.toContain('transition-all');
    expect(userMenuPopover).not.toContain('transition-all');
    expect(userMenuPopover).not.toContain('max-w-0');
    expect(userMenuPopover).toContain('transition-opacity');
    expect(userMenuPopover).toContain('transition-[opacity,transform]');
  });
});
