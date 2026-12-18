import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/lib/auth/server';

const { setCookie, request } = vi.hoisted(() => ({
  setCookie: vi.fn(),
  request: vi.fn<typeof fetch>(),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ origin: 'https://app.invalid' }),
  cookies: async () => ({ set: setCookie }),
}));

vi.mock('@/lib/env', () => ({
  getAuthEnv: () => ({
    NEON_AUTH_BASE_URL: 'https://auth.invalid/auth',
    NEON_AUTH_COOKIE_SECRET: 'only-for-local-sdk-tests'.repeat(3),
  }),
}));

// Exercise the installed SDK. No provider, browser session or database is involved.
describe('Neon Next.js adapter', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', request);
    request.mockResolvedValueOnce(Response.json({ user: { id: 'synthetic' } }, {
      headers: { 'set-cookie': 'test_refresh=synthetic; Path=/; HttpOnly; Secure' },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    request.mockReset();
    setCookie.mockReset();
  });

  it('preserves the session when a Server Component cannot write cookies', async () => {
    setCookie.mockImplementation(() => {
      throw new Error('Cookies can only be modified in a Server Action or Route Handler. Read more: test');
    });
    const result = await auth.getSession();
    expect(request).toHaveBeenCalledWith('https://auth.invalid/auth/get-session', expect.objectContaining({ method: 'GET' }));
    expect(setCookie).toHaveBeenCalled();
    expect(result.data?.user.id).toBe('synthetic');
  });

  it('writes refreshed cookies in a writable request context', async () => {
    await auth.getSession();
    expect(setCookie).toHaveBeenCalledWith('test_refresh', 'synthetic', expect.objectContaining({ secure: true, httpOnly: true }));
  });

  it('propagates unexpected cookie failures', async () => {
    setCookie.mockImplementation(() => { throw new Error('Unexpected cookie failure'); });
    await expect(auth.getSession()).rejects.toThrow('Unexpected cookie failure');
  });

  it('sends signup confirmation to verification, never OTP sign-in', async () => {
    const input = { email: 'signup@example.invalid', otp: '123456' };
    await auth.emailOtp.verifyEmail(input);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('https://auth.invalid/auth/email-otp/verify-email',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }));
  });
});
