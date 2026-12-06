import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { getRequestSession } from '@/lib/auth/request-session';
import { db } from '@/lib/db/client';
import { businessInvitations, businesses } from '@/lib/db/schema';
import { normaliseInviteEmail } from '@/lib/team/invite-format';

export async function listMyPendingInvites() {
  const user = (await getRequestSession())?.data?.user;
  const email = normaliseInviteEmail(user?.email ?? '');
  if (!email || user?.emailVerified !== true) return [];

  return db
    .select({
      id: businessInvitations.id,
      role: businessInvitations.role,
      expiresAt: businessInvitations.expires_at,
      legal_name: businesses.legal_name,
      trade_name: businesses.trade_name,
    })
    .from(businessInvitations)
    .innerJoin(businesses, eq(businesses.id, businessInvitations.business_id))
    .where(and(
      eq(businessInvitations.email, email),
      // The fixed predicate lets prepared queries use the partial index.
      sql`${businessInvitations.status} = 'pending'`,
      gt(businessInvitations.expires_at, new Date()),
    ))
    .orderBy(asc(businessInvitations.expires_at), asc(businessInvitations.id));
}
