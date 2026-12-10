import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

describe('SPA-M3: invoices tab & settings UX optimization guards', () => {
  it('app/(app)/invoices/page.tsx uses lightweight tab counts for the inactive tab', () => {
    const src = readSrc('app/(app)/invoices/page.tsx');
    expect(src).toContain('getCreditNotesTabCount');
    expect(src).toContain('getInvoicesTabCount');
    expect(src).toContain('emptyTabPage');
  });

  it('app/(app)/invoices/client.tsx uses useOptimistic for immediate tab highlight', () => {
    const src = readSrc('app/(app)/invoices/client.tsx');
    expect(src).toContain('useOptimistic');
    expect(src).toContain('setOptimisticTab(tab)');
    expect(src).toContain("optimisticTab === 'invoices'");
    expect(src).toContain("optimisticTab === 'credit_notes'");
  });

  it('components/app/settings/settings-client.tsx caches visited TeamTab and NotificationsTab', () => {
    const src = readSrc('components/app/settings/settings-client.tsx');
    expect(src).toContain('visitedTabs');
    expect(src).toContain("visitedTabs['Users & Roles']");
    expect(src).toContain('visitedTabs.Notifications');
    expect(src).toContain("active === 'Users & Roles' ? undefined : 'hidden'");
  });

  it('components/app/settings/settings-side-panel.tsx skips hidden tabs, narrows observer, and throttles scroll with rAF', () => {
    const src = readSrc('components/app/settings/settings-side-panel.tsx');
    expect(src).toContain("heading.closest('.hidden, [hidden]')");
    expect(src).toContain('characterData: true');
    expect(src).toContain('sectionsEqual');
    expect(src).toContain('scrollFrame = requestAnimationFrame');
    expect(src).toContain('setCurrent((prev) => (prev === next ? prev : next))');
  });
});
