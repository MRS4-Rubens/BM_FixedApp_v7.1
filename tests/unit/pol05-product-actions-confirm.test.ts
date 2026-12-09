import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-05: `ProductActions` previously deactivated products on a single click without `ConfirmDialog`, did not call
 * `router.refresh()` on success, and lacked a `catch` block for network failures.
 */
describe('POL-05: ProductActions uses ConfirmDialog, router.refresh, and error handling', () => {
  const src = read('components/app/products/product-actions.tsx');

  it('wraps deactivate/reactivate behind ConfirmDialog', () => {
    expect(src).toContain('<ConfirmDialog');
    expect(src).toContain('setConfirmOpen(true)');
    expect(src).toContain('onConfirm={handleConfirmToggle}');
  });

  it('calls router.refresh() on success and catches thrown errors', () => {
    expect(src).toContain('router.refresh()');
    expect(src).toContain('SERVER_UNREACHABLE_MESSAGE');
    expect(src).toMatch(/\}\s*catch\s*\{[\s\S]*?setError\(SERVER_UNREACHABLE_MESSAGE\);/);
  });
});
