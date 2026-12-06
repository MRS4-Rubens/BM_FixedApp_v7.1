import { createHash } from 'node:crypto';
import { getAppEnv, getLoginChallengeEnv } from '@/lib/env';
import { getRedis } from '@/lib/rate-limit/upstash';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TOKEN_LIFETIME_SECONDS = 300;
const REPLAY_STORE_TIMEOUT_MS = 2_000;

export type LoginChallengeResult = 'allowed' | 'invalid' | 'unavailable';

export function loginChallengeMessage(result: Exclude<LoginChallengeResult, 'allowed'>): string {
  return result === 'invalid'
    ? 'Complete the security check and try signing in again.'
    : 'The sign-in security check is temporarily unavailable. Please try again shortly.';
}

async function consumeVerifiedToken(token: string): Promise<LoginChallengeResult> {
  const digest = createHash('sha256').update(token).digest('hex');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      getRedis().set(`auth:login-challenge:${digest}`, '1', { nx: true, ex: TOKEN_LIFETIME_SECONDS }),
      new Promise<'unavailable'>((resolve) => {
        timeout = setTimeout(resolve, REPLAY_STORE_TIMEOUT_MS, 'unavailable');
      }),
    ]);
    if (result === 'unavailable') return result;
    return result === 'OK' ? 'allowed' : 'invalid';
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyLoginChallenge(token: string | null): Promise<LoginChallengeResult> {
  const config = getLoginChallengeEnv();
  if (!config.required) return 'allowed';
  if (!config.siteKey || !config.secretKey) return 'unavailable';
  if (!token || token.length > 2048) return 'invalid';

  try {
    const hostname = new URL(getAppEnv().NEXT_PUBLIC_APP_URL).hostname;
    const response = await fetch(VERIFY_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret: config.secretKey, response: token }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return 'unavailable';
    const verification: unknown = await response.json();
    if (!verification || typeof verification !== 'object' || !('success' in verification)) {
      return 'unavailable';
    }
    if ('error-codes' in verification && Array.isArray(verification['error-codes']) &&
        verification['error-codes'].some((code: unknown) => code === 'internal-error' ||
          code === 'invalid-input-secret' || code === 'missing-input-secret')) return 'unavailable';
    if (verification.success !== true || !('hostname' in verification) || verification.hostname !== hostname ||
        !('action' in verification) || verification.action !== 'login') return 'invalid';

    // Siteverify's replay protection can converge after concurrent redemptions.
    // Atomically consume the verified token across both app entry points.
    return await consumeVerifiedToken(token);
  } catch {
    return 'unavailable';
  }
}
