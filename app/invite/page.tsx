import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getRequestSession } from '@/lib/auth/request-session';
import { getCurrentAppUser } from '@/lib/auth/session';
import { formatIstDate } from '@/lib/invoices/ist-date';
import { listMyPendingInvites } from '@/lib/team/list-my-invites';
import { LEGACY_PENDING_INVITE_COOKIE } from '@/lib/team/pending-invite-cookie';
import { businessDisplayName } from '@/lib/team/team-db';
import { AcceptInviteButton, SwitchAccountButton } from './invite-actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Team invitations',
  robots: { index: false, follow: false },
};

export default async function InvitePage() {
  if ((await cookies()).has(LEGACY_PENDING_INVITE_COOKIE)) {
    redirect('/invite/clear-legacy');
  }

  const user = (await getRequestSession())?.data?.user;
  const appUser = user?.emailVerified === true && user.email ? await getCurrentAppUser() : null;
  const invites = appUser && !appUser.business_id ? await listMyPendingInvites() : [];

  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-lg flex-col justify-center gap-4 px-4 py-12">
      <h1 className="font-heading text-2xl font-bold">Team invitations</h1>
      {!user ? (
        <>
          <p className="text-sm text-muted-foreground">Log in or create an account with the e-mail address your invitation was sent to.</p>
          <div className="flex flex-wrap gap-3">
            <Link prefetch={false} href="/invite/continue?mode=login" className="btn-shine-navy rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground">Log in</Link>
            <Link prefetch={false} href="/invite/continue?mode=signup" className="rounded-lg border px-4 py-2 text-sm font-bold">Create account</Link>
          </div>
        </>
      ) : (
        <>
          {!appUser ? (
            <p className="text-sm text-muted-foreground">Verify your e-mail address to view team invitations.</p>
          ) : appUser.business_id ? (
            <p className="text-sm text-muted-foreground">Your account already belongs to a business. <Link href="/dashboard" className="font-semibold underline">Go to dashboard</Link></p>
          ) : invites.length === 0 ? (
            <p className="text-sm text-muted-foreground">There are no pending invitations for this account.</p>
          ) : (
            <ul className="space-y-3">
              {invites.map((invite) => {
                const name = businessDisplayName(invite);
                return (
                  <li key={invite.id} className="space-y-3 rounded-lg border bg-card p-4">
                    <h2 className="font-heading text-lg font-bold">Join {name}</h2>
                    <p className="text-sm text-muted-foreground">
                      {invite.role === 'accountant' ? 'Accountant (read-only access)' : 'Team member (staff access)'}
                      {' · Expires '}
                      {formatIstDate(invite.expiresAt, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                    <AcceptInviteButton invitationId={invite.id} businessName={name} />
                  </li>
                );
              })}
            </ul>
          )}
          <SwitchAccountButton />
        </>
      )}
    </main>
  );
}
