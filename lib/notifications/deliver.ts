import * as React from 'react';
import { inArray, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { businesses, users } from '@/lib/db/schema';
import { getMailer, type Mailer, type MailMessage } from '@/lib/email/mailer';
import { getAppEnv } from '@/lib/env';
import { appSender, supportReplyTo } from '@/lib/email/addresses';
import { NotificationEmail, type NotificationEmailItem } from '@/lib/email/templates/notification-email';
import { logError } from '@/lib/actions/_shared/logger';
import { toLoggableError } from '@/lib/actions/_shared/action-error-mapping';
import { isNotificationCategory } from './guards';
import { NOTIFICATION_SETTINGS_LINK } from './messages';
import { resolveNotificationPrefs, wantsEmail } from './prefs';

/** Only dispatch attempts count toward this limit. */
const NOTIFICATION_EMAIL_MAX_ATTEMPTS = 3;
/** A claim older than this belongs to a crashed sender and may be taken again. */
const STALE_CLAIM_MINUTES = 15;
const claimCutoff = sql`now() - make_interval(mins => ${STALE_CLAIM_MINUTES}::int)`;
/** Never e-mail news older than this (a long outage should not flood people with stale reminders). */
const MAX_AGE_DAYS = 3;
/** The daily summary lists at most this many items; the rest are counted. */
const DIGEST_MAX_ITEMS = 20;
const CLAIM_BATCH = 500;
const EMAIL_DISPATCH_CONCURRENCY = 5;

async function mapWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  let failure: { error: unknown } | undefined;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (!failure && nextIndex < items.length) {
        const index = nextIndex++;
        try {
          await worker(items[index]);
        } catch (error: unknown) {
          // Drain active dispatches before the caller reports failure.
          failure ??= { error };
        }
      }
    }),
  );
  if (failure) throw failure.error;
}

export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly react: React.ReactElement;
}

/** True means accepted, false means definitely rejected, and 'uncertain' means it may have been sent. */
export type EmailSender = (email: OutgoingEmail) => Promise<boolean | 'uncertain'>;

export interface DeliverySummary {
  readonly claimed: number;
  readonly sent: number;
  readonly skipped: number;
  readonly failed: number;
  readonly emails: number;
}

interface ClaimedRow {
  readonly id: string;
  readonly businessId: string;
  readonly userId: string;
  readonly category: string;
  readonly title: string;
  readonly body: string;
  readonly link: string | null;
  readonly urgent: boolean;
  readonly attempts: number;
  readonly claimedAt: string;
}

function asClaimedRow(value: unknown): ClaimedRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.business_id !== 'string' ||
    typeof row.user_id !== 'string' ||
    typeof row.category !== 'string' ||
    typeof row.title !== 'string' ||
    typeof row.body !== 'string' ||
    typeof row.urgent !== 'boolean' ||
    typeof row.claimed_at !== 'string'
  ) {
    return null;
  }
  const attempts = typeof row.email_attempts === 'number' ? row.email_attempts : Number(row.email_attempts);
  return {
    id: row.id,
    businessId: row.business_id,
    userId: row.user_id,
    category: row.category,
    title: row.title,
    body: row.body,
    link: typeof row.link === 'string' ? row.link : null,
    urgent: row.urgent,
    attempts: Number.isFinite(attempts) ? attempts : NOTIFICATION_EMAIL_MAX_ATTEMPTS,
    claimedAt: row.claimed_at,
  };
}

const defaultSender: EmailSender = async (email) => {
  let mailer: Mailer;
  let message: MailMessage;
  try {
    mailer = getMailer();
    message = {
      from: appSender('alerts'),
      to: [email.to],
      replyTo: supportReplyTo(),
      subject: email.subject,
      react: email.react,
    };
  } catch (error: unknown) {
    logError('notification-email', error, { reason: 'sender setup' });
    return false;
  }
  const result = await mailer.emails.send(message);
  if (!result.error) return true;
  logError('notification-email', toLoggableError(result.error), {});
  return result.error.deliveryUncertain ? 'uncertain' : false;
};

function claimKeys(rows: readonly ClaimedRow[]) {
  return sql.join(rows.map(({ id, claimedAt }) => sql`(${id}::uuid, ${claimedAt}::timestamptz)`), sql`, `);
}

/**
 * Atomically takes pending rows and stale claims that have not entered dispatch.
 * A sending row with a null claim time may already have reached the provider and cannot be reclaimed.
 * FOR UPDATE SKIP LOCKED means two senders running at once never take the same row.
 */
async function claimRows(onlyIds: readonly string[] | undefined): Promise<ClaimedRow[]> {
  const idFilter =
    onlyIds === undefined
      ? sql``
      : sql`AND n.urgent = true AND n.id IN (${sql.join(onlyIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const result = await db.execute(sql`
    UPDATE notifications AS target
    SET email_state = 'sending', email_claimed_at = now()
    WHERE target.id IN (
      SELECT n.id FROM notifications n
      WHERE (n.email_state = 'pending'
             OR (n.email_state = 'sending' AND n.email_claimed_at < ${claimCutoff}))
        AND n.email_attempts < ${NOTIFICATION_EMAIL_MAX_ATTEMPTS}::int
        AND n.created_at > now() - make_interval(days => ${MAX_AGE_DAYS}::int)
        ${idFilter}
      ORDER BY n.created_at
      LIMIT ${CLAIM_BATCH}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING target.id, target.business_id, target.user_id, target.category, target.title, target.body,
              target.link, target.urgent, target.email_attempts, target.email_claimed_at::text AS claimed_at
  `);
  return result.rows.map(asClaimedRow).filter((row): row is ClaimedRow => row !== null);
}

/** Persist the dispatch barrier for the entire e-mail, or for none of its rows.
 * An expired lease may be replaced. Until it is, its owner can still dispatch under the row lock.
 */
async function beginDispatch(rows: readonly ClaimedRow[]): Promise<boolean> {
  const expectedRows = rows.length;
  const result = await db.execute(sql`
    WITH owned AS MATERIALIZED (
      SELECT id FROM notifications
      WHERE (id, email_claimed_at) IN (${claimKeys(rows)}) AND email_state = 'sending'
        AND email_attempts < ${NOTIFICATION_EMAIL_MAX_ATTEMPTS}::int
      ORDER BY id
      FOR UPDATE
    )
    UPDATE notifications SET email_claimed_at = NULL, email_attempts = email_attempts + 1
    WHERE id IN (SELECT id FROM owned) AND (SELECT count(*) FROM owned) = ${expectedRows}::int
    RETURNING id
  `);
  return result.rows.length === expectedRows;
}

async function finishEmailRows(
  rows: readonly ClaimedRow[],
  phase: 'claimed' | 'dispatching',
  outcome: 'sent' | 'skipped' | 'retry' | 'failed',
): Promise<void> {
  if (rows.length === 0) return;
  const state = outcome === 'retry'
    ? sql`CASE WHEN email_attempts >= ${NOTIFICATION_EMAIL_MAX_ATTEMPTS}::int THEN 'failed' ELSE 'pending' END`
    : sql`${outcome}`;
  const owned = phase === 'dispatching'
    ? sql`email_claimed_at IS NULL AND (id, email_attempts) IN (
        ${sql.join(rows.map(({ id, attempts }) => sql`(${id}::uuid, ${attempts + 1}::int)`), sql`, `)})`
    : sql`(id, email_claimed_at) IN (${claimKeys(rows)})`;
  await db.execute(sql`
    UPDATE notifications
    SET email_state = ${state}, emailed_at = ${outcome === 'sent' ? sql`now()` : sql`NULL`},
        email_claimed_at = NULL
    WHERE email_state = 'sending' AND ${owned}
  `);
}

/** Close aged-out rows and abandoned claims that already used their last attempt. */
export async function expireStaleEmailQueue(): Promise<void> {
  await db.execute(sql`
    UPDATE notifications SET email_state = 'failed', email_claimed_at = NULL
    WHERE email_state IN ('pending', 'sending')
      AND (created_at <= now() - make_interval(days => ${MAX_AGE_DAYS}::int)
           OR (email_attempts >= ${NOTIFICATION_EMAIL_MAX_ATTEMPTS}::int AND email_claimed_at < ${claimCutoff}))
  `);
}

function absoluteUrl(appUrl: string, link: string | null): string | null {
  if (link === null || !link.startsWith('/') || link.startsWith('//')) return null;
  return `${appUrl}${link}`;
}

/**
 * Feature C: send the e-mails for notifications that are waiting.
 * - `ids` given (right after an event): only those URGENT rows, one e-mail each.
 * - no `ids` (the daily job): every waiting row; urgent ones one e-mail each, the rest grouped into ONE daily
 *   summary per person per business.
 * Before sending, each person's CURRENT address, membership and choices are re-checked; anything no longer wanted
 * is marked 'skipped'. Never throws for a single bad e-mail.
 */
export async function deliverNotificationEmails(
  options: { readonly ids?: readonly string[]; readonly send?: EmailSender } = {},
): Promise<DeliverySummary> {
  if (options.ids !== undefined && options.ids.length === 0) {
    return { claimed: 0, sent: 0, skipped: 0, failed: 0, emails: 0 };
  }
  const send = options.send ?? defaultSender;
  const claimed = await claimRows(options.ids);
  if (claimed.length === 0) return { claimed: 0, sent: 0, skipped: 0, failed: 0, emails: 0 };

  const userIds = [...new Set(claimed.map((row) => row.userId))];
  const businessIds = [...new Set(claimed.map((row) => row.businessId))];
  const [people, firms] = await Promise.all([
    db
      .select({ id: users.id, email: users.email, businessId: users.business_id, prefs: users.notification_prefs })
      .from(users)
      .where(inArray(users.id, userIds)),
    db
      .select({ id: businesses.id, legal: businesses.legal_name, trade: businesses.trade_name })
      .from(businesses)
      .where(inArray(businesses.id, businessIds)),
  ]);
  const personById = new Map(people.map((person) => [person.id, person]));
  const firmName = new Map(firms.map((firm) => [firm.id, firm.trade || firm.legal]));

  let appUrl: string;
  try {
    appUrl = getAppEnv().NEXT_PUBLIC_APP_URL;
  } catch (error: unknown) {
    // No app URL configured: give the rows back without consuming a dispatch attempt.
    logError('notification-email', error, { reason: 'app url' });
    await finishEmailRows(claimed, 'claimed', 'retry');
    return { claimed: claimed.length, sent: 0, skipped: 0, failed: claimed.length, emails: 0 };
  }
  const settingsUrl = `${appUrl}${NOTIFICATION_SETTINGS_LINK}`;

  const skipped: ClaimedRow[] = [];
  const groups = new Map<string, { to: string; businessId: string; rows: ClaimedRow[]; urgent: boolean }>();
  for (const row of claimed) {
    const person = personById.get(row.userId);
    const stillMember = person !== undefined && person.businessId === row.businessId;
    const address = person?.email ?? '';
    const category = isNotificationCategory(row.category) ? row.category : null;
    if (!stillMember || !address.includes('@') || category === null) {
      skipped.push(row);
      continue;
    }
    // A person who switched this off (or the summary off) since the row was created is respected now.
    if (!wantsEmail(resolveNotificationPrefs(person.prefs), category, row.urgent)) {
      skipped.push(row);
      continue;
    }
    const key = row.urgent ? `urgent:${row.id}` : `digest:${row.userId}:${row.businessId}`;
    const group = groups.get(key) ?? { to: address, businessId: row.businessId, rows: [], urgent: row.urgent };
    group.rows.push(row);
    groups.set(key, group);
  }
  await finishEmailRows(skipped, 'claimed', 'skipped');

  let sent = 0;
  let failed = 0;
  let emails = 0;
  await mapWithConcurrency([...groups.values()], EMAIL_DISPATCH_CONCURRENCY, async (group) => {
    const businessName = firmName.get(group.businessId) ?? 'your business';
    const shown = group.rows.slice(0, DIGEST_MAX_ITEMS);
    const items: NotificationEmailItem[] = shown.map((row) => ({
      title: row.title,
      body: row.body,
      url: absoluteUrl(appUrl, row.link),
    }));
    const first = group.rows[0];
    const heading = group.urgent && first ? first.title : 'Your daily update';
    const subject = group.urgent && first
      ? `${first.title} — ${businessName}`
      : `${group.rows.length} ${group.rows.length === 1 ? 'thing needs' : 'things need'} your attention — ${businessName}`;
    const email = {
      to: group.to,
      subject,
      react: React.createElement(NotificationEmail, {
        businessName,
        heading,
        items,
        moreCount: group.rows.length - shown.length,
        settingsUrl,
        appUrl: `${appUrl}/dashboard`,
      }),
    };
    if (!await beginDispatch(group.rows)) return;
    const result = await send(email).catch((error: unknown) => {
      logError('notification-email', error, {});
      return 'uncertain' as const;
    });
    const outcome = result === true ? 'sent' : result === false ? 'retry' : 'failed';
    await finishEmailRows(group.rows, 'dispatching', outcome);
    emails += 1;
    if (result === true) {
      sent += group.rows.length;
    } else {
      failed += group.rows.length;
    }
  });

  return { claimed: claimed.length, sent, skipped: skipped.length, failed, emails };
}
