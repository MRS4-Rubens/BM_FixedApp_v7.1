import { describe, expect, it } from 'vitest';
import { getClientIpIngress } from '@/lib/env';
import { getClientIp } from '@/lib/rate-limit/upstash';

describe('LIMIT-02 client IP for rate limiting', () => {
  it('requires an explicit opt-in on Render', () => {
    expect(getClientIpIngress({})).toBe('untrusted');
    expect(getClientIpIngress({ RENDER: 'true' })).toBe('untrusted');
    expect(getClientIpIngress({ TRUSTED_CLIENT_IP_INGRESS: 'render-public' })).toBe('untrusted');
    expect(getClientIpIngress({ RENDER: 'true', TRUSTED_CLIENT_IP_INGRESS: 'unexpected' })).toBe('untrusted');
    expect(getClientIpIngress({ RENDER: 'true', TRUSTED_CLIENT_IP_INGRESS: 'render-public' })).toBe('render-public');
  });

  it('ignores every forwarded header on unverified ingress', () => {
    expect(getClientIp(new Headers({
      'cf-connecting-ip': '203.0.113.10',
      'cf-ray': 'dummy-edge-marker',
      'x-forwarded-for': '192.0.2.1',
      'true-client-ip': '192.0.2.2',
      'x-real-ip': '192.0.2.3',
    }), 'untrusted')).toBe('unknown');
  });

  it('uses only the edge-supplied address in verified Render mode', () => {
    for (const hint of ['192.0.2.1', '198.51.100.1']) {
      expect(getClientIp(new Headers({
        'cf-connecting-ip': '203.0.113.10',
        'x-forwarded-for': hint,
        'true-client-ip': hint,
        'x-real-ip': hint,
      }), 'render-public')).toBe('203.0.113.10');
    }
  });

  it('uses one fallback for missing or ambiguous edge identity', () => {
    for (const edge of [null, '', 'invalid', '203.0.113.10, 203.0.113.10', '203.0.113.10:443', 'fe80::1%eth0']) {
      const headers = new Headers({
        'x-forwarded-for': '192.0.2.1',
        'true-client-ip': '192.0.2.2',
      });
      if (edge !== null) headers.set('cf-connecting-ip', edge);
      expect(getClientIp(headers, 'render-public')).toBe('unknown');
    }
  });

  it('rejects private, loopback, pseudo-IPv4 and shared Worker addresses', () => {
    for (const edge of ['10.0.0.1', '127.0.0.1', '100.64.0.1', '169.254.1.2', '240.0.1.2', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2a06:98c0:3600:0:0:0:0:103']) {
      expect(getClientIp(new Headers({ 'cf-connecting-ip': edge }), 'render-public'), edge).toBe('unknown');
    }
  });

  it('canonicalizes equivalent IPv6 and IPv4-mapped spellings into one key', () => {
    for (const edge of ['2001:DB8:0:0:0:0:0:2', '2001:db8::2']) {
      expect(getClientIp(new Headers({ 'cf-connecting-ip': edge }), 'render-public')).toBe('2001:db8::2');
    }
    for (const edge of ['::ffff:203.0.113.10', '0:0:0:0:0:ffff:cb00:710a', '203.0.113.10']) {
      expect(getClientIp(new Headers({ 'cf-connecting-ip': edge }), 'render-public')).toBe('203.0.113.10');
    }
  });
});
