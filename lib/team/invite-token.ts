import { randomBytes } from 'node:crypto';

/** Populate the existing unique, non-null token_hash column during the credential-free transition. */
export function generateInviteStorageHash(): string {
  return randomBytes(32).toString('hex');
}
