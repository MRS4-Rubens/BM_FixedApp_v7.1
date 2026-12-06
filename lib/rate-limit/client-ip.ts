import { isIP } from 'node:net';
import { getClientIpIngress } from '@/lib/env';

const SHARED_CLOUDFLARE_WORKER_IP = '2a06:98c0:3600::103';

function publicIpv4(ip: string): string | null {
  const [a = 0, b = 0] = ip.split('.').map(Number);
  if (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  ) return null;
  return ip;
}

function canonicalPublicIp(ip: string): string | null {
  if (ip.includes('%')) return null; // A zone identifier is local to an interface.
  const version = isIP(ip);
  if (version === 4) return publicIpv4(ip);
  if (version !== 6) return null;

  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (mapped?.[1] && mapped[2]) {
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    return publicIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  if (
    canonical === '::' || canonical === '::1' || canonical === SHARED_CLOUDFLARE_WORKER_IP ||
    /^(?:f[cd]|fe[89ab]|ff)/.test(canonical)
  ) return null;
  return canonical;
}

/**
 * Forwarded identity requires a server-selected policy. Next's Headers object
 * cannot prove the peer, so unverified ingress always shares one fallback.
 */
export function getClientIp(headers: Headers, ingress = getClientIpIngress()): string {
  if (ingress !== 'render-public') return 'unknown';
  const value = headers.get('cf-connecting-ip');
  return value === null ? 'unknown' : canonicalPublicIp(value.trim()) ?? 'unknown';
}
