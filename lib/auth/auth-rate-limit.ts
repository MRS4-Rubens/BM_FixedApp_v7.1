import { createHash } from 'node:crypto';
import type { AuthRouteKind } from '@/lib/auth/auth-path';
import { enforceRateLimit } from '@/lib/rate-limit/enforce';
import {
  loginEmailLimiter,
  loginIpLimiter,
  recoveryEmailLimiter,
  recoveryIpLimiter,
  signupIpLimiter,
  type RateLimiter,
} from '@/lib/rate-limit/upstash';

export type AuthRateLimitResult =
  | { allowed: true }
  | { allowed: false; reason: 'limited' | 'unavailable'; retryAfterSeconds: number };

export interface AuthLimiters {
  loginIp: RateLimiter;
  loginEmail: RateLimiter;
  signupIp: RateLimiter;
  recoveryIp: RateLimiter;
  recoveryEmail: RateLimiter;
}

const DEFAULT_LIMITERS: AuthLimiters = {
  loginIp: loginIpLimiter,
  loginEmail: loginEmailLimiter,
  signupIp: signupIpLimiter,
  recoveryIp: recoveryIpLimiter,
  recoveryEmail: recoveryEmailLimiter,
};

const IP_LIMITS = {
  login: { limiter: 'loginIp', policy: 'fail-open', scope: 'auth-login-ip' },
  signup: { limiter: 'signupIp', policy: 'fail-closed', scope: 'auth-signup' },
  recovery: { limiter: 'recoveryIp', policy: 'fail-closed', scope: 'auth-recovery-ip' },
} as const;

const EMAIL_LIMITS = {
  login: 'loginEmail',
  recovery: 'recoveryEmail',
} as const;

/** SHA-256 (first 32 hex chars) of the trimmed, lower-cased e-mail: stable key, no PII in Redis. */
export function hashEmailForRateLimit(email: string): string {
  const normalized = email.trim().toLowerCase();
  return createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

export async function enforceAuthIpRateLimit(
  kind: AuthRouteKind,
  ip: string,
  limiters: AuthLimiters = DEFAULT_LIMITERS,
): Promise<AuthRateLimitResult> {
  const { limiter, policy, scope } = IP_LIMITS[kind];
  const outcome = await enforceRateLimit({
    limiter: limiters[limiter],
    identifier: `${kind}:ip:${ip}`,
    policy,
    scope,
  });
  return outcome.allowed ? { allowed: true } : outcome;
}

export async function enforceAuthEmailRateLimit(
  kind: keyof typeof EMAIL_LIMITS,
  email: string | null,
  limiters: AuthLimiters = DEFAULT_LIMITERS,
): Promise<AuthRateLimitResult> {
  if (!email) return { allowed: true };

  const outcome = await enforceRateLimit({
    limiter: limiters[EMAIL_LIMITS[kind]],
    identifier: `${kind}:email:${hashEmailForRateLimit(email)}`,
    policy: IP_LIMITS[kind].policy,
    scope: `auth-${kind}-email`,
  });
  return outcome.allowed ? { allowed: true } : outcome;
}

export async function enforceLoginRateLimit(
  args: { ip: string; email: string | null },
  limiters?: AuthLimiters,
): Promise<AuthRateLimitResult> {
  if (args.ip === 'unknown' && args.email) {
    return enforceAuthEmailRateLimit('login', args.email, limiters);
  }
  const ip = await enforceAuthIpRateLimit('login', args.ip, limiters);
  return ip.allowed ? enforceAuthEmailRateLimit('login', args.email, limiters) : ip;
}

export function enforceSignupRateLimit(
  args: { ip: string },
  limiters?: AuthLimiters,
): Promise<AuthRateLimitResult> {
  return enforceAuthIpRateLimit('signup', args.ip, limiters);
}

export async function enforceRecoveryRateLimit(
  args: { ip: string; email: string | null },
  limiters?: AuthLimiters,
): Promise<AuthRateLimitResult> {
  const ip = await enforceAuthIpRateLimit('recovery', args.ip, limiters);
  return ip.allowed ? enforceAuthEmailRateLimit('recovery', args.email, limiters) : ip;
}

export function rateLimitUserMessage(result: Extract<AuthRateLimitResult, { allowed: false }>): string {
  if (result.reason === 'limited') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  return 'This service is temporarily unavailable. Please try again in a few minutes.';
}

