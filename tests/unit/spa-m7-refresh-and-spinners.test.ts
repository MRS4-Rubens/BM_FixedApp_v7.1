import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

describe('SPA-M7: eliminate redundant router.refresh() and add credit-note pending UI', () => {
  it.each([
    'components/app/credit-notes/credit-note-detail.tsx',
    'components/app/customers/customer-actions.tsx',
    'components/app/products/product-actions.tsx',
    'components/app/invoices/delete-draft-button.tsx',
    'app/(admin)/admin/admin-console/use-claim-actions.ts',
    'app/(admin)/admin/admin-console/use-manage-subscription.ts',
    'app/(admin)/admin/admin-console/edit-payee-dialog.tsx',
    'app/(admin)/admin/admin-console/reject-claim-dialog.tsx',
  ])('removes redundant router.refresh() in %s after revalidatePath actions', (relPath) => {
    const src = readSrc(relPath);
    expect(src).not.toContain('router.refresh(');
  });

  it('preserves router.push(redirectTo) in delete-draft-button.tsx', () => {
    const src = readSrc('components/app/invoices/delete-draft-button.tsx');
    expect(src).toContain('router.push(redirectTo)');
  });

  it('adds Loader2 pending spinners and labels on CreditNoteDetail', () => {
    const src = readSrc('components/app/credit-notes/credit-note-detail.tsx');
    expect(src).toContain('Loader2');
    expect(src).toContain("pendingAction === 'delete'");
    expect(src).toContain('Deleting...');
    expect(src).toContain("pendingAction === 'finalize'");
    expect(src).toContain('Finalizing...');
  });

  it('adds Loader2 pending spinners, labels, and O(1) Map lookup on CreditNoteForm', () => {
    const src = readSrc('components/app/credit-notes/credit-note-form.tsx');
    expect(src).toContain('Loader2');
    expect(src).toContain("pendingAction === 'draft'");
    expect(src).toContain('Saving Draft...');
    expect(src).toContain("pendingAction === 'finalize'");
    expect(src).toContain('Finalizing...');
    expect(src).toContain('lineCreditByOriginalId');
    expect(src).not.toContain('preview.lines.find');
  });
});
