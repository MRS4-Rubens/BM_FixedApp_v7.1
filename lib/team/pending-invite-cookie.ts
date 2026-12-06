import { cookies } from 'next/headers';
import { INVITE_PATH } from '@/lib/team/invite-format';

/** One-shot, non-secret marker for opening the invitations page after authentication. */
export const LEGACY_PENDING_INVITE_COOKIE = 'bm_pending_invite';
export const PENDING_INVITE_COOKIE = 'bm_invite_return';
export const PENDING_INVITE_MARKER = 'open';

export const PENDING_INVITE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: 30 * 60,
};

export async function takePendingInvitePath(): Promise<string | null> {
  try {
    const jar = await cookies();
    if (jar.has(LEGACY_PENDING_INVITE_COOKIE)) jar.delete(LEGACY_PENDING_INVITE_COOKIE);
    const marker = jar.get(PENDING_INVITE_COOKIE)?.value;
    if (marker === undefined) return null;
    jar.delete(PENDING_INVITE_COOKIE);
    return marker === PENDING_INVITE_MARKER ? INVITE_PATH : null;
  } catch {
    return null;
  }
}

export async function clearPendingInviteCookie(): Promise<void> {
  try {
    const jar = await cookies();
    if (jar.has(LEGACY_PENDING_INVITE_COOKIE)) jar.delete(LEGACY_PENDING_INVITE_COOKIE);
    jar.delete(PENDING_INVITE_COOKIE);
  } catch {
    // Not in a request scope that can write cookies.
  }
}
