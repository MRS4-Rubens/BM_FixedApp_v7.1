import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * BUG-01: `executeFinalize` is invoked from `ConfirmDialog.onConfirm`, which intentionally swallows thrown errors
 * ("Errors should be handled by caller"). Without a `catch` block in `executeFinalize`, a network drop or thrown
 * exception leaves the dialog stuck open with no user-facing error message.
 */
describe('BUG-01: executeFinalize handles thrown/network errors visibly', () => {
  const hook = read('components/app/invoices/invoice-form/use-invoice-submit.ts');
  const start = hook.indexOf('const executeFinalize = async');
  const executeFinalize = hook.slice(start, hook.indexOf('return {', start));

  it('catches thrown errors, closes both confirmation dialogs, and sets SERVER_UNREACHABLE_MESSAGE', () => {
    expect(start).toBeGreaterThan(-1);
    expect(executeFinalize).toMatch(/\}\s*catch\s*(?:\([^)]*\))?\s*\{[\s\S]*?setShowFinalizeDialog\(false\);[\s\S]*?setShowCrossFyDialog\(false\);[\s\S]*?setGlobalError\(SERVER_UNREACHABLE_MESSAGE\);[\s\S]*?\}\s*finally\s*\{[\s\S]*?setIsFinalizing\(false\);/);
  });
});
