import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-07: `.agents/` contains local skill helper scripts that are not part of the web application and should be
 * excluded by ESLint's `globalIgnores`, matching `.claude/**`.
 */
describe('POL-07: eslint.config.mjs ignores .agents/**', () => {
  const src = read('eslint.config.mjs');

  it('includes .agents/** in globalIgnores', () => {
    expect(src).toContain("'.agents/**'");
  });
});
