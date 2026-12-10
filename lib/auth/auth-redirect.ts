import { redirect } from 'next/navigation';

export type AuthRedirectSearchParams = Record<string, string | string[] | undefined>;

export function buildAuthRedirectTarget(
  mode: 'login' | 'signup',
  rawParams?: AuthRedirectSearchParams,
): string {
  const params = new URLSearchParams();
  if (rawParams) {
    for (const [key, value] of Object.entries(rawParams)) {
      if (typeof value === 'string') {
        params.set(key, value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          params.append(key, item);
        }
      }
    }
  }
  params.set('auth', mode);
  return `/?${params.toString()}`;
}

export async function redirectToAuthModal(
  mode: 'login' | 'signup',
  searchParams?: Promise<AuthRedirectSearchParams>,
): Promise<never> {
  const resolved = searchParams ? await searchParams : undefined;
  redirect(buildAuthRedirectTarget(mode, resolved));
}
