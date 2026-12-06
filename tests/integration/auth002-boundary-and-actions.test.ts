/**
 * Note: PGlite and in-memory mocks cannot reproduce real Redis network latency
 * or multi-worker Redis contention. Concurrency and network outage scenarios
 * are simulated deterministically via mock rate-limiter state.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  redisOutage: false,
  counts: new Map<string, number>(),
  signInResponse: { data: { user: { id: 'usr_123', name: 'User', email: 'user@example.com' } }, error: null } as unknown,
  signUpResponse: { data: { user: { id: 'usr_456', name: 'User 2', email: 'user2@example.com' }, token: 'tok_abc' }, error: null } as unknown,
  signInThrows: null as unknown,
  ensureAppUserMock: vi.fn(),
  forwarded: vi.fn(),
  consumeChallenge: vi.fn(),
  clientIp: '127.0.0.1',
  ipPolicy: null as 'render-public' | 'untrusted' | null,
}));

function makeControllableLimiter(limit: number) {
  return {
    limit: vi.fn(async (identifier: string) => {
      if (state.redisOutage) {
        throw new Error('Upstash Redis connection timeout');
      }
      const count = (state.counts.get(identifier) ?? 0) + 1;
      state.counts.set(identifier, count);
      const success = count <= limit;
      return {
        success,
        limit,
        remaining: Math.max(0, limit - count),
        reset: Date.now() + 60_000,
        pending: Promise.resolve(),
      };
    }),
  };
}

vi.mock('@/lib/rate-limit/upstash', async () => {
  const { getClientIp } = await import('@/lib/rate-limit/client-ip');
  return {
    loginIpLimiter: makeControllableLimiter(30),
    loginEmailLimiter: makeControllableLimiter(10),
    signupIpLimiter: makeControllableLimiter(3),
    recoveryIpLimiter: makeControllableLimiter(10),
    recoveryEmailLimiter: makeControllableLimiter(3),
    getRedis: () => ({ set: state.consumeChallenge }),
    getClientIp: (headers: Headers) => state.ipPolicy ? getClientIp(headers, state.ipPolicy) : state.clientIp,
    checkRateLimit: async (limiter: { limit: (id: string) => Promise<{ success: boolean; reset: number }> }, id: string) => {
      const res = await limiter.limit(id);
      return {
        allowed: res.success,
        retryAfterSeconds: Math.max(1, Math.ceil((res.reset - Date.now()) / 1000)),
      };
    },
  };
});

vi.mock('@/lib/auth/server', () => ({
  auth: {
    handler: () => ({
      GET: vi.fn(async (req: Request) => new Response(JSON.stringify({ status: 'ok', url: req.url }), { status: 200 })),
      POST: vi.fn(async (req: Request) => {
        state.forwarded(req);
        return new Response(await req.text(), { status: 200 });
      }),
    }),
    signIn: {
      email: vi.fn(async () => {
        if (state.signInThrows) throw state.signInThrows;
        return state.signInResponse;
      }),
    },
    signUp: {
      email: vi.fn(async () => state.signUpResponse),
    },
  },
}));

vi.mock('@/lib/auth/ensure-app-user', () => ({
  ensureAppUser: vi.fn(async (args) => state.ensureAppUserMock(args)),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-forwarded-for': state.clientIp })),
}));

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('@/lib/actions/_shared/logger', () => ({
  logError: vi.fn(),
}));

import { POST, GET } from '@/lib/../app/api/auth/[...path]/route';
import { loginAction } from '@/lib/../app/(auth)/login/actions';
import { signupAction } from '@/lib/../app/(auth)/signup/actions';
import { hashEmailForRateLimit } from '@/lib/auth/auth-rate-limit';
import { auth } from '@/lib/auth/server';

describe('AUTH-002: Boundary & Server Action Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.redisOutage = false;
    state.counts.clear();
    state.clientIp = '127.0.0.1';
    state.ipPolicy = null;
    state.signInResponse = { data: { user: { id: 'usr_123', name: 'User', email: 'user@example.com' } }, error: null };
    state.signUpResponse = { data: { user: { id: 'usr_456', name: 'User 2', email: 'user2@example.com' }, token: 'tok_abc' }, error: null };
    state.signInThrows = null;
    state.ensureAppUserMock.mockResolvedValue({ id: 'local_usr_1' });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('Turnstile email sign-in without IP trust', () => {
    const apiContext = { params: Promise.resolve({ path: ['sign-in', 'email'] }) };
    const owner = 'owner@example.invalid';
    const staff = 'staff@example.invalid';
    const dummyPassword = 'dummy-test-password';
    const verified = { success: true, hostname: 'ci.example.invalid', action: 'login' };

    function configureChallenge() {
      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ci.example.invalid');
      vi.stubEnv('NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY', 'dummy-public-key');
      vi.stubEnv('LOGIN_TURNSTILE_SECRET_KEY', 'dummy-private-key');
      state.ipPolicy = 'untrusted';
      const consumed = new Set<string>();
      state.consumeChallenge.mockImplementation(async (key: string) => {
        if (consumed.has(key)) return null;
        consumed.add(key);
        return 'OK';
      });
      const verify = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
        async () => Response.json(verified),
      );
      vi.stubGlobal('fetch', verify);
      return verify;
    }

    function apiLogin(email: string, token?: string) {
      const headers = new Headers({ 'content-type': 'application/json' });
      if (token) headers.set('x-login-challenge-token', token);
      const request = new Request('https://ci.example.invalid/api/auth/sign-in/email', {
        method: 'POST', headers, body: JSON.stringify({ email, password: dummyPassword }),
      });
      return POST(request, apiContext);
    }

    function actionLogin(email: string, token?: string) {
      const form = new FormData();
      form.set('email', email);
      form.set('password', dummyPassword);
      if (token) form.set('loginChallengeToken', token);
      return loginAction(null, form);
    }

    it('gates both paths before charging another account and allows independent verified sign-ins', async () => {
      const verify = configureChallenge();
      expect((await apiLogin(owner)).status).toBe(403);
      expect(await actionLogin(staff)).toEqual({ error: 'Complete the security check and try signing in again.' });
      expect(verify).not.toHaveBeenCalled();
      expect(state.counts.size).toBe(0);
      expect(state.forwarded).not.toHaveBeenCalled();
      expect(auth.signIn.email).not.toHaveBeenCalled();

      expect((await apiLogin(owner, 'dummy-owner-token')).status).toBe(200);
      await expect(actionLogin(staff, 'dummy-staff-token')).rejects.toThrow('NEXT_REDIRECT:/dashboard');
      expect(state.counts.get('login:email:' + hashEmailForRateLimit(owner))).toBe(1);
      expect(state.counts.get('login:email:' + hashEmailForRateLimit(staff))).toBe(1);
      expect(state.counts.has('login:ip:unknown')).toBe(false);
      expect(state.forwarded.mock.calls[0]?.[0].headers.get('x-login-challenge-token')).toBeNull();

      const [url, init] = verify.mock.calls[0]!;
      expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
      expect([...new URLSearchParams(String(init.body))]).toEqual([
        ['secret', 'dummy-private-key'], ['response', 'dummy-owner-token'],
      ]);
    });

    it('consumes a token only once across concurrent requests on both entry points', async () => {
      configureChallenge();
      const results = await Promise.allSettled([
        apiLogin(owner, 'duplicate-token'),
        actionLogin(staff, 'duplicate-token'),
      ]);
      expect(results).toHaveLength(2);
      expect(state.consumeChallenge).toHaveBeenCalledTimes(2);
      const [key, , options] = state.consumeChallenge.mock.calls[0]!;
      expect(key).toMatch(/^auth:login-challenge:[a-f0-9]{64}$/);
      expect(options).toEqual({ nx: true, ex: 300 });
      expect(state.consumeChallenge.mock.calls[1]?.[0]).toBe(key);
      expect(state.forwarded.mock.calls.length + vi.mocked(auth.signIn.email).mock.calls.length).toBe(1);
    });

    it.each([
      { success: false, 'error-codes': ['timeout-or-duplicate'] },
      { ...verified, action: 'signup' },
      { ...verified, hostname: 'other.example.invalid' },
    ])('rejects invalid provider responses without reaching auth', async (answer) => {
      configureChallenge().mockResolvedValueOnce(Response.json(answer));
      expect((await apiLogin(owner, 'dummy-invalid-token')).status).toBe(403);
      expect(state.consumeChallenge).not.toHaveBeenCalled();
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it('fails closed when the verifier or replay store is unavailable', async () => {
      configureChallenge().mockRejectedValueOnce(new Error('Mock verifier unavailable'));
      expect((await apiLogin(owner, 'dummy-outage-token')).status).toBe(503);
      state.consumeChallenge.mockRejectedValueOnce(new Error('Mock Redis unavailable'));
      expect((await apiLogin(owner, 'dummy-valid-token')).status).toBe(503);
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it('requires configured keys on Render before either sign-in path can proceed', async () => {
      const verify = configureChallenge();
      vi.stubEnv('RENDER', 'true');
      vi.stubEnv('NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY', undefined);
      vi.stubEnv('LOGIN_TURNSTILE_SECRET_KEY', undefined);
      expect((await apiLogin(owner, 'dummy-token')).status).toBe(503);
      expect(await actionLogin(staff, 'dummy-token')).toEqual({
        error: 'The sign-in security check is temporarily unavailable. Please try again shortly.',
      });
      expect(verify).not.toHaveBeenCalled();
      expect(state.forwarded).not.toHaveBeenCalled();
      expect(auth.signIn.email).not.toHaveBeenCalled();
    });
  });

  describe('Route Boundary Guard (/api/auth/[...path])', () => {
    const maxBodyBytes = 16 * 1024;

    function postLogin(email: string, requestHeaders: Record<string, string> = {}) {
      const request = new Request('https://ci.example.invalid/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...requestHeaders },
        body: JSON.stringify({ email }),
      });
      return POST(request, { params: Promise.resolve({ path: ['sign-in', 'email'] }) });
    }

    it('allows two accounts on one verified IP and keeps their email limits separate', async () => {
      state.ipPolicy = 'render-public';
      const sharedIp = '203.0.113.10';
      const owner = 'owner@example.invalid';
      const staff = 'staff@example.invalid';
      const ownerBucket = 'login:email:' + hashEmailForRateLimit(owner);
      const staffBucket = 'login:email:' + hashEmailForRateLimit(staff);
      const ipBucket = 'login:ip:' + sharedIp;

      expect((await postLogin(owner, {
        'cf-connecting-ip': sharedIp, 'x-forwarded-for': '192.0.2.1',
      })).status).toBe(200);
      expect((await postLogin(staff, {
        'cf-connecting-ip': sharedIp, 'x-forwarded-for': '192.0.2.2',
      })).status).toBe(200);
      expect([...state.counts]).toEqual([[ipBucket, 2], [ownerBucket, 1], [staffBucket, 1]]);

      state.counts.set(ownerBucket, 10);
      expect((await postLogin(owner, { 'cf-connecting-ip': sharedIp })).status).toBe(429);
      expect((await postLogin(staff, { 'cf-connecting-ip': sharedIp })).status).toBe(200);

      state.counts.set(ipBucket, 30);
      expect((await postLogin(staff, {
        'cf-connecting-ip': sharedIp, 'x-forwarded-for': '198.51.100.9',
      })).status).toBe(429);
      expect(state.forwarded).toHaveBeenCalledTimes(3);
      expect(state.counts.get(ipBucket)).toBe(31);
    });

    it('keeps a second account available after repeated logins with no trusted IP', async () => {
      state.ipPolicy = 'untrusted';
      const first = 'owner@example.invalid';
      const second = 'staff@example.invalid';
      for (let attempt = 0; attempt < 35; attempt++) {
        const response = await postLogin(first, {
          'cf-connecting-ip': attempt % 2 === 0 ? '203.0.113.10' : '203.0.113.11',
          'x-forwarded-for': attempt % 2 === 0 ? '192.0.2.1' : '192.0.2.2',
        });
        expect(response.status).toBe(attempt < 10 ? 200 : 429);
      }
      expect((await postLogin(second)).status).toBe(200);
      expect([...state.counts]).toEqual([
        ['login:email:' + hashEmailForRateLimit(first), 35],
        ['login:email:' + hashEmailForRateLimit(second), 1],
      ]);
      expect(state.forwarded).toHaveBeenCalledTimes(11);
    });

    it('keeps unidentified sign-ins in the shared quota without blocking email sign-in', async () => {
      state.ipPolicy = 'untrusted';
      const bucket = 'login:ip:unknown';
      state.counts.set(bucket, 30);
      expect((await postLogin(' ', { 'cf-connecting-ip': '203.0.113.10' })).status).toBe(429);
      expect((await postLogin('staff@example.invalid', {
        'cf-connecting-ip': '203.0.113.11', 'x-forwarded-for': '192.0.2.2',
      })).status).toBe(200);
      expect(state.counts.get(bucket)).toBe(31);
      expect(state.forwarded).toHaveBeenCalledOnce();
    });

    function postStream(
      path: string[],
      body: ReadableStream<Uint8Array>,
      headers: HeadersInit = {},
      pathname = path.join('/'),
      signal?: AbortSignal,
    ) {
      const init = { method: 'POST', body, headers, duplex: 'half', signal };
      const request = new Request('https://ci.example.invalid/api/auth/' + pathname, init);
      return POST(request, { params: Promise.resolve({ path }) });
    }

    it('rejects an oversized email sign-in before using the account fallback', async () => {
      state.ipPolicy = 'untrusted';
      const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.close());
      const body = new ReadableStream({ pull }, { highWaterMark: 0 });
      const response = await postStream(['sign-in', 'email'], body, {
        'content-length': String(maxBodyBytes + 1),
      });

      expect(response.status).toBe(413);
      expect(pull).not.toHaveBeenCalled();
      expect(state.counts.size).toBe(0);
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it.each([
      { path: ['sign-in', 'email'], bucket: 'login', attempts: 30, pathname: 'sign%2Din/email' },
      { path: ['sign-up', 'email'], bucket: 'signup', attempts: 3, pathname: 'sign-up/email' },
      { path: ['reset-password'], bucket: 'recovery', attempts: 10, pathname: 'reset-password' },
    ])('checks the $bucket IP bucket before reading even one body chunk', async ({ path, bucket, attempts, pathname }) => {
      state.counts.set(bucket + ':ip:' + state.clientIp, attempts);
      const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.close());
      const body = new ReadableStream({ pull }, { highWaterMark: 0 });
      const response = await postStream(path, body, {}, pathname);

      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBeTruthy();
      expect(pull).not.toHaveBeenCalled();
      expect(state.forwarded).not.toHaveBeenCalled();
      expect([...state.counts]).toEqual([[bucket + ':ip:' + state.clientIp, attempts + 1]]);
    });

    it('rejects a declared oversized body without reading or forwarding it', async () => {
      const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.close());
      const body = new ReadableStream({ pull }, { highWaterMark: 0 });
      const response = await postStream(['sign-out'], body, { 'content-length': String(maxBodyBytes + 1) });

      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
      expect(pull).not.toHaveBeenCalled();
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it.each([undefined, '1'])('counts streamed bytes even with absent or understated length (%s)', async (length) => {
      const chunk = new TextEncoder().encode('é'.repeat(maxBodyBytes / 4 + 1));
      const cancel = vi.fn();
      const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.enqueue(chunk));
      const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
      const headers: HeadersInit = length === undefined ? {} : { 'content-length': length };
      const response = await postStream(['sign-in', 'email'], body, headers);

      expect(response.status).toBe(413);
      expect(pull).toHaveBeenCalledTimes(2);
      expect(cancel).toHaveBeenCalledOnce();
      expect(state.forwarded).not.toHaveBeenCalled();
      expect([...state.counts]).toEqual([['login:ip:' + state.clientIp, 1]]);
    });

    it('preserves accepted bytes and headers at the inclusive size limit', async () => {
      const json = '{ "email": "guest@example.com" }';
      const payload = json.padEnd(maxBodyBytes, ' ');
      const bytes = new TextEncoder().encode(payload);
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 8));
          controller.enqueue(bytes.subarray(8));
          controller.close();
        },
      });
      const response = await postStream(['sign-in', 'email'], body, {
        'content-type': 'application/json; charset=utf-8',
        cookie: 'fixture=dummy',
        origin: 'https://ci.example.invalid',
      });

      expect(response.status).toBe(200);
      expect(await response.text()).toBe(payload);
      expect(state.forwarded).toHaveBeenCalledOnce();
      const [forwarded] = state.forwarded.mock.calls[0] as [Request];
      expect(forwarded.headers.get('origin')).toBe('https://ci.example.invalid');
      expect(forwarded.headers.get('cookie')).toBe('fixture=dummy');
      expect(forwarded.url).toBe('https://ci.example.invalid/api/auth/sign-in/email');
      expect([...state.counts]).toEqual([
        ['login:ip:' + state.clientIp, 1],
        ['login:email:' + hashEmailForRateLimit('guest@example.com'), 1],
      ]);
    });

    it('rejects a broken stream without sending partial data to Neon', async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error('fixture stream closed'));
        },
      }, { highWaterMark: 0 });
      const response = await postStream(['sign-out'], body);

      expect(response.status).toBe(400);
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it('times out an unfinished read without waiting for stream cleanup', async () => {
      vi.useFakeTimers();
      try {
        const cancel = vi.fn(() => new Promise<void>(() => {}));
        const body = new ReadableStream<Uint8Array>({ cancel }, { highWaterMark: 0 });
        const pending = postStream(['sign-out'], body);

        await vi.advanceTimersByTimeAsync(15_000);
        const response = await pending;
        expect(response.status).toBe(408);
        expect(await response.json()).toMatchObject({ code: 'REQUEST_TIMEOUT' });
        expect(cancel).toHaveBeenCalledOnce();
        expect(body.locked).toBe(false);
        expect(state.forwarded).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('cancels an interrupted upload and clears the deadline', async () => {
      vi.useFakeTimers();
      try {
        const controller = new AbortController();
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({ cancel }, { highWaterMark: 0 });
        const pending = postStream(['sign-out'], body, {}, 'sign-out', controller.signal);
        await vi.advanceTimersByTimeAsync(0);
        expect(body.locked).toBe(true);

        controller.abort();
        const response = await pending;
        expect(response.status).toBe(400);
        expect(cancel).toHaveBeenCalledOnce();
        expect(body.locked).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
        expect(state.forwarded).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not forward a request that disconnected before its body could be read', async () => {
      const pull = vi.fn();
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
      const response = await postStream(['sign-out'], body, {}, 'sign-out', AbortSignal.abort());
      expect(response.status).toBe(400);
      expect(pull).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledOnce();
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it('clears the deadline when a normal request completes', async () => {
      vi.useFakeTimers();
      try {
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(new TextEncoder().encode('email=guest%40example.com'));
            stream.close();
          },
          cancel,
        });
        const response = await postStream(['sign-out'], body, { 'content-type': 'application/x-www-form-urlencoded' });
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('email=guest%40example.com');
        expect(state.forwarded).toHaveBeenCalledOnce();
        expect(cancel).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('rate-limits 20 POSTs to /api/auth/sign-in/email: first 10 pass, later return 429 with Retry-After and code', async () => {
      const email = 'target@example.com';
      const results: Response[] = [];

      for (let i = 0; i < 20; i++) {
        const req = new Request('http://localhost:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '198.51.100.1',
          },
          body: JSON.stringify({ email, password: 'StrongPassword123!' }),
        });
        const res = await POST(req, { params: Promise.resolve({ path: ['sign-in', 'email'] }) });
        results.push(res);
      }

      // First 10 requests pass through to the handler (echoing body)
      for (let i = 0; i < 10; i++) {
        expect(results[i].status).toBe(200);
        const data = (await results[i].json()) as { email: string };
        expect(data.email).toBe(email);
      }

      // Requests 11 to 20 are blocked at the boundary with 429
      for (let i = 10; i < 20; i++) {
        expect(results[i].status).toBe(429);
        expect(results[i].headers.get('Retry-After')).toBeTruthy();
        const body = (await results[i].json()) as { code: string; message: string };
        expect(body.code).toBe('RATE_LIMITED');
        expect(body.message).toBe('Too many requests. Please try again later.');
      }
    });

    it('limits by email even if request comes from a different IP', async () => {
      const email = 'cross-ip@example.com';

      // Exhaust 10 email attempts from IP A
      state.clientIp = '10.0.0.1';
      for (let i = 0; i < 10; i++) {
        const req = new Request('http://localhost:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
          body: JSON.stringify({ email, password: 'Pass' }),
        });
        await POST(req, { params: Promise.resolve({ path: ['sign-in', 'email'] }) });
      }

      // 11th attempt from a DIFFERENT IP B must still be blocked by email limiter
      state.clientIp = '10.0.0.2';
      const reqFromIpB = new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
        body: JSON.stringify({ email, password: 'Pass' }),
      });
      const blockedRes = await POST(reqFromIpB, { params: Promise.resolve({ path: ['sign-in', 'email'] }) });
      expect(blockedRes.status).toBe(429);
    });

    it('returns 404 for passwordless email-code sign-in without forwarding', async () => {
      const request = new Request('https://example.test/api/auth/sign-in/email-otp', { method: 'POST' });
      const response = await POST(request, { params: Promise.resolve({ path: ['sign-in', 'email-otp'] }) });

      expect(response.status).toBe(404);
      expect(state.forwarded).not.toHaveBeenCalled();
    });

    it.each([
      'email-otp/send-verification-otp',
      'email-otp/verify-email',
      'request-password-reset',
      'reset-password',
    ])('still forwards the %s request', async (endpoint) => {
      const url = 'https://example.test/api/auth/' + endpoint;
      const request = new Request(url, { method: 'POST' });
      const response = await POST(request, { params: Promise.resolve({ path: endpoint.split('/') }) });

      expect(response.status).toBe(200);
      expect(state.forwarded).toHaveBeenCalledOnce();
    });

    it('forwards sign-out from a framework-wrapped request', async () => {
      const url = 'https://example.test/api/auth/sign-out';
      const request = new Proxy(new Request(url, {
        method: 'POST',
        headers: { cookie: 'test-session=fixture' },
      }), {
        get: (target, property) => Reflect.get(target, property, target),
      });

      const response = await POST(request, { params: Promise.resolve({ path: ['sign-out'] }) });

      expect(response.status).toBe(200);
      expect(state.forwarded).toHaveBeenCalledOnce();
      const [forwarded] = state.forwarded.mock.calls[0] as [Request];
      expect(forwarded.url).toBe(url);
      expect(forwarded.method).toBe('POST');
      expect(forwarded.headers.get('cookie')).toBe('test-session=fixture');
      expect(forwarded.body).toBeNull();
    });

    it('never rate-limits GET /api/auth/get-session or POST /api/auth/sign-out', async () => {
      const getReq = new Request('http://localhost:3000/api/auth/get-session', { method: 'GET' });
      const getRes = await GET(getReq, { params: Promise.resolve({ path: ['get-session'] }) });
      expect(getRes.status).toBe(200);

      for (let i = 0; i < 40; i++) {
        const signOutReq = new Request('http://localhost:3000/api/auth/sign-out', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        const signOutRes = await POST(signOutReq, { params: Promise.resolve({ path: ['sign-out'] }) });
        expect(signOutRes.status).toBe(200);
      }
    });

    it('blocks 4th sign-up attempt from the same IP with 429', async () => {
      state.clientIp = '192.0.2.55';
      const results: Response[] = [];

      for (let i = 0; i < 4; i++) {
        const req = new Request('http://localhost:3000/api/auth/sign-up/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.55' },
          body: JSON.stringify({ email: `user${i}@example.com`, password: 'Password123!', name: 'User' }),
        });
        const res = await POST(req, { params: Promise.resolve({ path: ['sign-up', 'email'] }) });
        results.push(res);
      }

      expect(results[0].status).toBe(200);
      expect(results[1].status).toBe(200);
      expect(results[2].status).toBe(200);
      expect(results[3].status).toBe(429);
      const body = (await results[3].json()) as { code: string };
      expect(body.code).toBe('RATE_LIMITED');
    });

    it('handles outage: login POST fails open (200), signup and recovery return 503', async () => {
      state.redisOutage = true;

      // Login: fail-open -> reaches handler
      const loginReq = new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'open@example.com', password: 'Pass' }),
      });
      const loginRes = await POST(loginReq, { params: Promise.resolve({ path: ['sign-in', 'email'] }) });
      expect(loginRes.status).toBe(200);

      // Signup: fail-closed -> 503
      const signupReq = new Request('http://localhost:3000/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'closed@example.com', password: 'Pass', name: 'Name' }),
      });
      const signupRes = await POST(signupReq, { params: Promise.resolve({ path: ['sign-up', 'email'] }) });
      expect(signupRes.status).toBe(503);
      const signupBody = (await signupRes.json()) as { code: string };
      expect(signupBody.code).toBe('SERVICE_UNAVAILABLE');

      // Recovery: fail-closed -> 503
      const recoveryReq = new Request('http://localhost:3000/api/auth/forget-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'recovery@example.com' }),
      });
      const recoveryRes = await POST(recoveryReq, { params: Promise.resolve({ path: ['forget-password'] }) });
      expect(recoveryRes.status).toBe(503);
    });
  });

  describe('Server Actions (loginAction & signupAction)', () => {
    it('loginAction with limiter outage does not crash and returns normal auth failure', async () => {
      state.redisOutage = true;
      state.signInResponse = { data: null, error: { message: 'Invalid credentials' } };

      const fd = new FormData();
      fd.append('email', 'test@example.com');
      fd.append('password', 'wrong-pass-1');

      const result = await loginAction(null, fd);
      expect(result).toEqual({ error: 'Invalid credentials' });
    });

    it('loginAction when rate-limited returns user message and skips signIn', async () => {
      const email = 'target@example.com';
      const hash = hashEmailForRateLimit(email);
      // Set count to 11 to trigger block (> 10)
      state.counts.set(`login:email:${hash}`, 11);

      const fd = new FormData();
      fd.append('email', email);
      fd.append('password', 'anypassword');

      const result = await loginAction(null, fd);
      expect(result).toEqual({ error: 'Too many attempts. Please wait a moment and try again.' });
      expect(auth.signIn.email).not.toHaveBeenCalled();
    });

    it('signupAction blocks weak passwords and skips signUp', async () => {
      const fd = new FormData();
      fd.append('ownerName', 'Jane');
      fd.append('email', 'jane@example.com');
      fd.append('password', 'password123');
      fd.append('confirmPassword', 'password123');

      const result = await signupAction(null, fd);
      expect(result).toEqual({ error: 'This password is too common. Please choose a different one.' });
      expect(auth.signUp.email).not.toHaveBeenCalled();
    });

    it('signupAction blocks mismatched passwords with legacy error', async () => {
      const fd = new FormData();
      fd.append('ownerName', 'Jane');
      fd.append('email', 'jane@example.com');
      fd.append('password', 'correct horse battery');
      fd.append('confirmPassword', 'different horse battery');

      const result = await signupAction(null, fd);
      expect(result).toEqual({ error: 'Passwords do not match.' });
      expect(auth.signUp.email).not.toHaveBeenCalled();
    });

    it('signupAction with limiter outage returns temporarily unavailable', async () => {
      state.redisOutage = true;

      const fd = new FormData();
      fd.append('ownerName', 'Jane');
      fd.append('email', 'jane@example.com');
      fd.append('password', 'correct horse battery');
      fd.append('confirmPassword', 'correct horse battery');

      const result = await signupAction(null, fd);
      expect(result).toEqual({
        error: 'This service is temporarily unavailable. Please try again in a few minutes.',
      });
      expect(auth.signUp.email).not.toHaveBeenCalled();
    });

    it('successful loginAction calls ensureAppUser and redirects to /dashboard', async () => {
      const fd = new FormData();
      fd.append('email', 'valid@example.com');
      fd.append('password', 'ValidPassphrase123');

      await expect(loginAction(null, fd)).rejects.toThrow('NEXT_REDIRECT:/dashboard');
      expect(state.ensureAppUserMock).toHaveBeenCalledWith({
        authUserId: 'usr_123',
        displayName: 'User',
        email: 'user@example.com',
      });
    });

    it('ensureAppUser rejection does NOT prevent login redirect', async () => {
      state.ensureAppUserMock.mockRejectedValueOnce(new Error('DB failure'));

      const fd = new FormData();
      fd.append('email', 'valid@example.com');
      fd.append('password', 'ValidPassphrase123');

      // Still redirects successfully to dashboard
      await expect(loginAction(null, fd)).rejects.toThrow('NEXT_REDIRECT:/dashboard');
    });

    it('thrown error with body.message returns that message, while unknown error returns generic text', async () => {
      state.signInThrows = { body: { message: 'Your account has been deactivated.' } };

      const fd1 = new FormData();
      fd1.append('email', 'valid@example.com');
      fd1.append('password', 'ValidPassphrase123');
      const res1 = await loginAction(null, fd1);
      expect(res1).toEqual({ error: 'Your account has been deactivated.' });

      // Unknown/raw internal error
      state.signInThrows = new Error('Database connection reset at 10.0.0.1:5432');
      const res2 = await loginAction(null, fd1);
      expect(res2).toEqual({ error: 'We could not sign you in right now. Please try again.' });
      expect(res2.error).not.toContain('Database');
    });
  });
});
