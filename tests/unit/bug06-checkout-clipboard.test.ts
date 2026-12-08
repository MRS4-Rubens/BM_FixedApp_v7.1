import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * BUG-06: `navigator.clipboard.writeText` rejects in non-HTTPS contexts or when clipboard permissions are denied.
 * `copyToClipboard` must await `writeText` inside `try/catch`, only mark `copiedField` on success, and surface a
 * manual-copy fallback message on failure instead of throwing an unhandled promise rejection.
 */
describe('BUG-06: checkout copyToClipboard guards navigator.clipboard.writeText', () => {
  const src = read('app/(app)/checkout/checkout-form.tsx');
  const start = src.indexOf('const copyToClipboard =');
  const body = src.slice(start, src.indexOf('// Form submission handler', start));

  it('awaits navigator.clipboard?.writeText inside try/catch before setting copiedField', () => {
    expect(start).toBeGreaterThan(-1);
    expect(body).toContain('const copyToClipboard = async');
    expect(body).toContain('!navigator.clipboard?.writeText');
    expect(body).toContain('await navigator.clipboard.writeText(text)');

    const writeIdx = body.indexOf('await navigator.clipboard.writeText(text)');
    const copiedIdx = body.indexOf('setCopiedField(fieldKey)');
    expect(copiedIdx).toBeGreaterThan(writeIdx);
  });

  it('clears copiedField and sets a fallback formError in catch', () => {
    expect(body).toMatch(/\}\s*catch\s*\{[\s\S]*?setCopiedField\(null\);[\s\S]*?setFormError\(/);
  });
});
