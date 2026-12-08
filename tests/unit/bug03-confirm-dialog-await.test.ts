import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * BUG-03: `ConfirmDialog` awaits `await onConfirm()` before closing (`onOpenChange(false)`). Wrapping `onConfirm` in
 * `startTransition(async () => ...)` returns `void` synchronously, closing the dialog before the server action
 * completes and hiding the loading spinner and thrown errors.
 */
describe('BUG-03: ConfirmDialog handlers await server actions directly without startTransition', () => {
  it('delete-draft-button.tsx awaits deleteInvoiceDraft without startTransition', () => {
    const src = read('components/app/invoices/delete-draft-button.tsx');
    expect(src).not.toContain('startTransition');
    expect(src).toContain('const handleConfirmDelete = async () =>');
    expect(src).toContain('await deleteInvoiceDraft({ id: invoiceId })');
    expect(src).toContain('catch (err: unknown)');
  });

  it('invoice-detail.tsx awaits emailInvoice and sendPaymentReminder without startTransition', () => {
    const src = read('components/app/invoices/invoice-detail.tsx');
    expect(src).not.toContain('startTransition');
    expect(src).toContain('async function onConfirmEmail()');
    expect(src).toContain('await emailInvoice({ invoiceId: invoice.id })');
    expect(src).toContain('async function onConfirmReminder()');
    expect(src).toContain('await sendPaymentReminder({ invoiceId: invoice.id })');
    expect(src).toContain('SERVER_UNREACHABLE_MESSAGE');
  });

  it('credit-note-detail.tsx awaits finalizeCreditNote and deleteCreditNoteDraft without startTransition', () => {
    const src = read('components/app/credit-notes/credit-note-detail.tsx');
    expect(src).not.toContain('startTransition');
    expect(src).toContain('const onConfirmFinalize = async () =>');
    expect(src).toContain('await finalizeCreditNote({ id: creditNote.id })');
    expect(src).toContain('const onConfirmDelete = async () =>');
    expect(src).toContain('await deleteCreditNoteDraft({ id: creditNote.id })');
    expect(src).toContain('SERVER_UNREACHABLE_MESSAGE');
  });
});
