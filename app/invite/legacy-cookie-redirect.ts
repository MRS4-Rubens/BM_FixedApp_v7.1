import { NextResponse, type NextRequest } from 'next/server';
import { INVITE_PATH } from '@/lib/team/invite-format';
import { LEGACY_PENDING_INVITE_COOKIE, PENDING_INVITE_COOKIE_OPTIONS } from '@/lib/team/pending-invite-cookie';

export function expireLegacyInviteCookie(response: NextResponse): void {
  response.cookies.set(LEGACY_PENDING_INVITE_COOKIE, '', { ...PENDING_INVITE_COOKIE_OPTIONS, maxAge: 0 });
}

export function redirectToInviteWithoutLegacyCookie(request: NextRequest) {
  const response = NextResponse.redirect(new URL(INVITE_PATH, request.url));
  response.headers.set('Cache-Control', 'private, no-store');
  expireLegacyInviteCookie(response);
  return response;
}
