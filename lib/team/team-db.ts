import { eq, sql } from 'drizzle-orm';
import type { DbTransaction } from '@/lib/db/client';
import { businesses } from '@/lib/db/schema';
import { ActionError } from '@/lib/actions/_shared/errors';
import { getPlanEntitlements } from '@/lib/subscriptions/entitlements';
import type { SeatUsage } from '@/lib/team/seats';

/**
 * Server-only team helpers (feature A). Every seat decision is taken while holding the business row lock
 * (SELECT ... FOR UPDATE), so two invites/joins for the same business can never both take the last seat.
 */
export async function lockBusinessForTeam(tx: DbTransaction, businessId: string) {
  const [business] = await tx
    .select({
      id: businesses.id,
      legal_name: businesses.legal_name,
      trade_name: businesses.trade_name,
      subscription_plan: businesses.subscription_plan,
      subscription_status: businesses.subscription_status,
      trial_ends_at: businesses.trial_ends_at,
      subscription_activated_at: businesses.subscription_activated_at,
      subscription_ends_at: businesses.subscription_ends_at,
    })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .for('update');
  if (!business) {
    throw new ActionError('Business profile not found.', { code: 'NOT_FOUND' });
  }
  return business;
}

export type LockedTeamBusiness = Awaited<ReturnType<typeof lockBusinessForTeam>>;

export function businessDisplayName(business: Pick<LockedTeamBusiness, 'legal_name' | 'trade_name'>): string {
  return business.trade_name?.trim() || business.legal_name;
}

export async function readSeatUsage(
  tx: DbTransaction,
  business: LockedTeamBusiness,
  now: Date,
): Promise<SeatUsage> {
  const businessId = business.id;
  const result = await tx.execute<{ members: string | number; open_invites: string | number }>(sql`
    SELECT
      (SELECT count(*)::int FROM users WHERE business_id = ${businessId}::uuid) AS members,
      (SELECT count(*)::int FROM business_invitations
       WHERE business_id = ${businessId}::uuid
         AND status = 'pending'
         AND expires_at > ${now}) AS open_invites
  `);
  const row = result.rows[0];
  return {
    members: Number(row?.members ?? 0),
    openInvites: Number(row?.open_invites ?? 0),
    limit: getPlanEntitlements(business).teamUserLimit,
  };
}

export function assertBusinessNotSuspendedForTeam(business: LockedTeamBusiness): void {
  if (getPlanEntitlements(business).isSuspended) {
    throw new ActionError('This business account is suspended. Please contact platform support.', {
      code: 'ACCOUNT_SUSPENDED',
    });
  }
}
