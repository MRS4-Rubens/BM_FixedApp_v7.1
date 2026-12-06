/** Shared invitation URL, expiry and email rules. */
export const INVITE_PATH = '/invite';
export const INVITE_TTL_DAYS = 7;

export function computeInviteExpiry(now: Date): Date {
  return new Date(now.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export function isInviteExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}

export function normaliseInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Mask a user e-mail address for the admin account list. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}
