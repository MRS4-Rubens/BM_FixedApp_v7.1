import { NextResponse, type NextRequest } from 'next/server';
import { INVITE_PATH } from '@/lib/team/invite-format';

export function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL(INVITE_PATH, request.url));
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
