import { sql, type SQL } from 'drizzle-orm';
import { ARCHIVAL_LEASE_SECONDS, ARCHIVAL_MAX_ATTEMPTS, type ArchivalKind } from './archival-config';

const TABLE_BY_KIND = { invoice: 'invoices', credit_note: 'credit_notes' } as const satisfies Record<ArchivalKind, string>;
const table = (kind: ArchivalKind): SQL => sql.raw(TABLE_BY_KIND[kind]);

/** Minimal structural type satisfied by the Drizzle db handle; adapt with a tiny adapter if Drizzle's type is not assignable. NO `any`. */
export interface SqlExecutor {
  execute(query: SQL): PromiseLike<{ readonly rows: readonly unknown[] }>;
}

export interface ClaimedDocument {
  readonly id: string;
  readonly attempts: number;
  readonly claimId: string;
  readonly businessId: string;
}

function isClaimRow(value: unknown): value is { id: string; archival_attempts: number; archival_claim_id: string; business_id: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'archival_attempts' in value &&
    typeof value.archival_attempts === 'number' &&
    'archival_claim_id' in value &&
    typeof value.archival_claim_id === 'string' &&
    'business_id' in value &&
    typeof value.business_id === 'string'
  );
}

function toClaims(rows: readonly unknown[]): ClaimedDocument[] {
  return rows.filter(isClaimRow).map((row) => ({
    id: row.id, attempts: row.archival_attempts, claimId: row.archival_claim_id, businessId: row.business_id,
  }));
}

const PENDING_ARCHIVE = sql`lifecycle_status = 'finalized' AND archival_status IN ('pending', 'failed')`;
const LEASE_CUTOFF = sql`now() - make_interval(secs => ${ARCHIVAL_LEASE_SECONDS}::double precision)`;
const CLAIMABLE = sql`${PENDING_ARCHIVE}
  AND archival_attempts < ${ARCHIVAL_MAX_ATTEMPTS}
  AND (archival_claimed_at IS NULL OR archival_claimed_at < ${LEASE_CUTOFF})`;
const TAKE_CLAIM = sql`archival_attempts = archival_attempts + 1, archival_claimed_at = now(), archival_claim_id = gen_random_uuid()`;
const RELEASE_CLAIM = sql`archival_claimed_at = NULL, archival_claim_id = NULL`;

function activeClaim(claim: ClaimedDocument): SQL {
  return sql`id = ${claim.id} AND business_id = ${claim.businessId}
    AND archival_claim_id = ${claim.claimId} AND archival_claimed_at >= ${LEASE_CUTOFF}
    AND ${PENDING_ARCHIVE}`;
}

/** Claim ONE specific document (post-finalize path). Plain UPDATE: waits briefly for a concurrent row lock instead of skipping. */
export async function claimDocumentById(db: SqlExecutor, kind: ArchivalKind, id: string): Promise<ClaimedDocument | null> {
  const result = await db.execute(sql`UPDATE ${table(kind)}
    SET ${TAKE_CLAIM}
    WHERE id = ${id} AND ${CLAIMABLE}
    RETURNING id, business_id, archival_attempts, archival_claim_id`);
  return toClaims(result.rows)[0] ?? null;
}

/**
 * Claim up to `limit` documents for the sweep. SKIP LOCKED: busy rows are simply left for the next run.
 * SVC-02: `excludeIds` = documents already claimed in THIS sweep run. Without it a document that just failed (status
 * 'failed', lease released) was the oldest claimable row again, so one run re-claimed it until all 5 attempts were
 * gone and a short outage at 01:30 IST left it permanently unarchived. Now each document gets at most one attempt per
 * run, so the 5-attempt budget spans 5 nights.
 */
export async function claimBatch(
  db: SqlExecutor,
  kind: ArchivalKind,
  limit: number,
  excludeIds: readonly string[] = [],
): Promise<ClaimedDocument[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RangeError('limit must be an integer 1..50');
  const notAlreadyTried =
    excludeIds.length === 0
      ? sql`TRUE`
      : sql`id NOT IN (${sql.join(excludeIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const result = await db.execute(sql`UPDATE ${table(kind)}
    SET ${TAKE_CLAIM}
    WHERE id IN (
      SELECT id FROM ${table(kind)} WHERE ${CLAIMABLE} AND ${notAlreadyTried}
      ORDER BY finalized_at ASC NULLS LAST, id ASC
      LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id, business_id, archival_attempts, archival_claim_id`);
  return toClaims(result.rows);
}

export async function markArchived(db: SqlExecutor, kind: ArchivalKind, claim: ClaimedDocument, storageKey: string): Promise<boolean> {
  const result = await db.execute(sql`UPDATE ${table(kind)}
    SET pdf_storage_key = ${storageKey}, archival_status = 'archived', archived_at = now(), ${RELEASE_CLAIM}
    WHERE ${activeClaim(claim)} RETURNING id`);
  return result.rows.length > 0;
}

/**
 * SVC-04: renew the lease just before the slow render request. The claim is taken BEFORE the document waits in the
 * Cloudflare queue (10.5 s per render), so a long queue could outlive the 300 s lease and let another run claim and
 * render the same document again. Never touches an archived row.
 */
export async function refreshClaim(db: SqlExecutor, kind: ArchivalKind, claim: ClaimedDocument): Promise<boolean> {
  const result = await db.execute(sql`UPDATE ${table(kind)}
    SET archival_claimed_at = now()
    WHERE ${activeClaim(claim)} RETURNING id`);
  return result.rows.length > 0;
}

/** Never downgrades an already-archived row (a late failure from an expired lease must not undo a success). */
export async function markFailed(db: SqlExecutor, kind: ArchivalKind, claim: ClaimedDocument): Promise<boolean> {
  const result = await db.execute(sql`UPDATE ${table(kind)}
    SET archival_status = 'failed', ${RELEASE_CLAIM}
    WHERE ${activeClaim(claim)} RETURNING id`);
  return result.rows.length > 0;
}

/** Configuration problem (not a document problem): give the attempt back and release the lease. */
export async function refundAttempt(db: SqlExecutor, kind: ArchivalKind, claim: ClaimedDocument): Promise<boolean> {
  const result = await db.execute(sql`UPDATE ${table(kind)}
    SET archival_attempts = GREATEST(archival_attempts - 1, 0), ${RELEASE_CLAIM}
    WHERE ${activeClaim(claim)} RETURNING id`);
  return result.rows.length > 0;
}

export async function countExhausted(db: SqlExecutor, kind: ArchivalKind): Promise<number> {
  const result = await db.execute(sql`SELECT count(*)::int AS n FROM ${table(kind)}
    WHERE lifecycle_status = 'finalized' AND archival_status <> 'archived' AND archival_attempts >= ${ARCHIVAL_MAX_ATTEMPTS}`);
  const row = result.rows[0];
  return typeof row === 'object' && row !== null && 'n' in row && typeof row.n === 'number' ? row.n : 0;
}

export async function countStalePending(
  db: SqlExecutor,
  kind: ArchivalKind,
  olderThanMinutes: number,
): Promise<number> {
  const result = await db.execute(sql`SELECT count(*)::int AS n FROM ${table(kind)}
    WHERE lifecycle_status = 'finalized'
      AND archival_status IN ('pending', 'failed')
      AND archival_attempts < ${ARCHIVAL_MAX_ATTEMPTS}
      AND finalized_at < now() - make_interval(mins => ${olderThanMinutes}::int)`);
  const row = result.rows[0];
  if (typeof row === 'object' && row !== null && 'n' in row) {
    if (typeof row.n === 'number') return row.n;
    if (typeof row.n === 'string') return parseInt(row.n, 10) || 0;
  }
  return 0;
}
