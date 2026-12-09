import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-02: `/credit-notes/new` does not exist in `app/(app)`. The actual routes are `/credit-notes` and the dynamic
 * `/invoices/[id]/credit-note/new` page.
 */
describe('POL-02: save-invoice-settings revalidates real credit-note routes', () => {
  const src = read('lib/actions/invoices/save-invoice-settings.ts');

  it('uses the public list URL and the grouped dynamic page path', () => {
    const creditNoteForm = '/(app)/invoices/[id]/credit-note/new';
    expect(existsSync(join(process.cwd(), 'app', creditNoteForm, 'page.tsx'))).toBe(true);
    expect(src).not.toContain("revalidatePath('/credit-notes/new')");
    expect(src).toContain("revalidatePath('/credit-notes')");
    expect(src).toContain(`revalidatePath('${creditNoteForm}', 'page')`);
  });
});
