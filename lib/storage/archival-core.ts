import * as Sentry from '@sentry/nextjs';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { invoices, creditNotes, financialYears } from '@/lib/db/schema';
import { isEnvConfigError } from '@/lib/env';
import {
  buildArchivalHtml,
  type PreloadedCreditNoteRow,
  type PreloadedInvoiceRow,
} from '@/lib/pdf/archival-document';
import { PdfRenderError, renderHtmlToPdfBuffer } from '@/lib/pdf/html-to-pdf-provider';
import { deleteFileFromStorage, uploadFileToStorage } from '@/lib/storage/idrive';
import { logError } from '@/lib/actions/_shared/logger';
import {
  ARCHIVAL_MAX_ATTEMPTS,
  type ArchivalKind,
} from './archival-config';
import {
  claimDocumentById,
  markArchived,
  markFailed,
  refreshClaim,
  refundAttempt,
  type ClaimedDocument,
} from './archival-claims';

export interface ArchivalResult {
  readonly success: boolean;
  readonly skipped?: boolean;
  readonly error?: string;
}

/** SVC-04: the lease renewal runs inside the shared render queue, so it must never hold the queue for long. */
const LEASE_REFRESH_DEADLINE_MS = 3_000;

class LostArchivalClaim extends PdfRenderError {
  constructor() {
    super('network', 'The archival claim is no longer active.');
  }
}

const CLAIM_LOST = { success: false, skipped: true, error: 'The archival claim is no longer active.' } as const;

async function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function alertArchivalExhausted(kind: ArchivalKind, id: string, attempts: number): void {
  Sentry.captureMessage('Document archival exhausted all attempts', {
    level: 'error',
    tags: { scope: 'archival-exhausted', document_type: kind },
    extra: { documentId: id, attempts },
  });
}

type LoadedDocument =
  | { readonly kind: 'invoice'; readonly row: PreloadedInvoiceRow }
  | { readonly kind: 'credit_note'; readonly row: PreloadedCreditNoteRow };

async function loadDocumentRow(kind: ArchivalKind, { id, businessId }: ClaimedDocument): Promise<LoadedDocument | null> {
  if (kind === 'invoice') {
    const rows = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.business_id, businessId)));
    return rows[0] ? { kind: 'invoice', row: rows[0] } : null;
  }
  const rows = await db
    .select()
    .from(creditNotes)
    .where(and(eq(creditNotes.id, id), eq(creditNotes.business_id, businessId)));
  return rows[0] ? { kind: 'credit_note', row: rows[0] } : null;
}

async function loadFinancialYearLabel(financialYearId: string): Promise<string | null> {
  const rows = await db
    .select({ label: financialYears.label })
    .from(financialYears)
    .where(eq(financialYears.id, financialYearId));
  return rows[0]?.label ?? null;
}

/**
 * Executes render, upload, and database update for an already-claimed document.
 * Called by `archiveDocument` (after claim) and `runArchivalSweep` (after batch claim).
 */
export async function archiveClaimedDocument(
  kind: ArchivalKind,
  claim: ClaimedDocument,
): Promise<ArchivalResult> {
  const { id, attempts } = claim;
  try {
    const loaded = await loadDocumentRow(kind, claim);
    if (!loaded) {
      throw new Error(`${kind === 'invoice' ? 'Invoice' : 'Credit note'} not found`);
    }
    const doc = {
      businessId: loaded.row.business_id,
      financialYearId: loaded.row.financial_year_id,
    };

    const [fyLabel, { html }] = await Promise.all([
      loadFinancialYearLabel(doc.financialYearId),
      buildArchivalHtml(kind, id, loaded.row),
    ]);
    if (!fyLabel) {
      throw new Error('Financial year not found');
    }
    const pdfBuffer = await renderHtmlToPdfBuffer(html, {
      // SVC-04: bound the renewal wait. A confirmed lost claim does not enter the renderer.
      onTurn: async () => {
        let active: boolean;
        try {
          active = await withDeadline(refreshClaim(db, kind, claim), LEASE_REFRESH_DEADLINE_MS, 'Archival lease refresh');
        } catch (refreshErr: unknown) {
          logError('archival-refresh-claim-failed', refreshErr, { kind, documentId: id });
          return;
        }
        if (!active) throw new LostArchivalClaim();
      },
    });
    const pathPrefix = kind === 'invoice' ? 'invoices' : 'credit-notes';
    // A late upload must never overwrite the PDF another worker published.
    const storageKey = `${pathPrefix}/${doc.businessId}/${fyLabel}/${id}/${randomUUID()}.pdf`;

    await uploadFileToStorage(storageKey, pdfBuffer, 'application/pdf');
    // Only delete after an explicit no-match. A database error may have followed a committed update.
    if (!await markArchived(db, kind, claim, storageKey)) {
      try {
        await deleteFileFromStorage(storageKey);
      } catch (cleanupError: unknown) {
        logError('archival-unused-pdf-cleanup-failed', cleanupError, { kind, documentId: id, storageKey });
      }
      return CLAIM_LOST;
    }

    return { success: true };
  } catch (error: unknown) {
    if (error instanceof LostArchivalClaim) return CLAIM_LOST;
    // Configuration problem or a full render queue (SVC-04): not the document's fault, give the attempt back.
    if (isEnvConfigError(error) || (error instanceof PdfRenderError && error.kind === 'busy')) {
      try {
        if (!await refundAttempt(db, kind, claim)) return CLAIM_LOST;
      } catch (refundErr: unknown) {
        logError('archival-refund-failed', refundErr, { kind, documentId: id });
      }
      return { success: false, error: error.message };
    }

    logError('archival-failed', error, { kind, documentId: id, attempts });

    try {
      if (!await markFailed(db, kind, claim)) return CLAIM_LOST;
      if (attempts >= ARCHIVAL_MAX_ATTEMPTS) alertArchivalExhausted(kind, id, attempts);
    } catch (markErr: unknown) {
      logError('archival-mark-failed', markErr, { kind, documentId: id });
    }

    const message = error instanceof Error ? error.message : 'Unknown archival error';
    return { success: false, error: message };
  }
}

/**
 * Claims and archives one document by ID (used for post-finalize single-document archival).
 */
export async function archiveDocument(kind: ArchivalKind, id: string): Promise<ArchivalResult> {
  const claim = await claimDocumentById(db, kind, id);
  if (claim === null) {
    return {
      success: false,
      skipped: true,
      error: 'Not claimable (already archived, leased by another worker, exhausted, or not finalized).',
    };
  }
  return archiveClaimedDocument(kind, claim);
}
