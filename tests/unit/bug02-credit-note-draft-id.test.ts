import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * BUG-02: If `saveCreditNoteDraft` succeeds and `finalizeCreditNote` subsequently fails, retrying Save Draft or
 * Finalize & Issue must reuse the newly created draft ID rather than passing `existingCreditNoteId` (`undefined`)
 * and creating an orphaned duplicate draft credit note.
 */
describe('BUG-02: CreditNoteForm persists and reuses saved draftId across retries', () => {
  const source = read('components/app/credit-notes/credit-note-form.tsx');

  it('initializes draftId state from existingCreditNoteId', () => {
    expect(source).toContain('const [draftId, setDraftId] = useState<string | undefined>(existingCreditNoteId);');
  });

  it('passes draftId to saveCreditNoteDraft and calls setDraftId(cnId) before finalizeCreditNote', () => {
    const handleSaveStart = source.indexOf('const handleSave =');
    const handleSaveBody = source.slice(handleSaveStart, source.indexOf('return (', handleSaveStart));

    expect(handleSaveStart).toBeGreaterThan(-1);
    expect(handleSaveBody).toContain('id: draftId,');
    expect(handleSaveBody).not.toContain('id: existingCreditNoteId,');

    const setDraftIdx = handleSaveBody.indexOf('setDraftId(cnId);');
    const finalizeIdx = handleSaveBody.indexOf('finalizeCreditNote({ id: cnId })');
    expect(setDraftIdx).toBeGreaterThan(-1);
    expect(finalizeIdx).toBeGreaterThan(setDraftIdx);
  });
});
