import { NextResponse, type NextRequest } from 'next/server';
import {
  PENDING_INVITE_COOKIE,
  PENDING_INVITE_COOKIE_OPTIONS,
  PENDING_INVITE_MARKER,
} from '@/lib/team/pending-invite-cookie';

export function GET(request: NextRequest) {
  const auth = request.nextUrl.searchParams.get('mode') === 'signup' ? 'signup' : 'login';
  const destination = new URL('/', request.url);
  destination.searchParams.set('auth', auth);

  const response = NextResponse.redirect(destination);
  response.cookies.set(PENDING_INVITE_COOKIE, PENDING_INVITE_MARKER, PENDING_INVITE_COOKIE_OPTIONS);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
