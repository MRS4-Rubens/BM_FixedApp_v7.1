import { auth } from '@/lib/auth/server';
import { classifyAuthRoute } from '@/lib/auth/auth-path';
import {
  enforceAuthEmailRateLimit,
  enforceAuthIpRateLimit,
  enforceLoginRateLimit,
  type AuthRateLimitResult,
} from '@/lib/auth/auth-rate-limit';
import { getClientIp } from '@/lib/rate-limit/upstash';
import { loginChallengeMessage, verifyLoginChallenge } from '@/lib/auth/login-challenge';

// All Neon Auth API calls (sign-in, sign-up, session refresh, …) are served by this single catch-all.
// AUTH-002: state-changing auth calls are rate-limited HERE (the identity boundary), not only in the UI Server Actions.
const handlers = auth.handler();
type PostArgs = Parameters<(typeof handlers)['POST']>;
type PostResult = ReturnType<(typeof handlers)['POST']>;

const MAX_AUTH_BODY_BYTES = 16 * 1024;
const AUTH_BODY_READ_TIMEOUT_MS = 15_000;
const LOGIN_CHALLENGE_HEADER = 'x-login-challenge-token';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requestTooLarge(): Response {
  return Response.json({ message: 'Request body is too large.', code: 'PAYLOAD_TOO_LARGE' }, { status: 413 });
}

function unreadableBody(): Response {
  return Response.json({ message: 'Could not read the request body.', code: 'INVALID_REQUEST' }, { status: 400 });
}

/** Buffer only accepted bytes, so neither email extraction nor Neon can read an unbounded request. */
async function readAuthBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null | Response> {
  const length = request.headers.get('content-length');
  if (length !== null && /^\d+$/.test(length) && Number(length) > MAX_AUTH_BODY_BYTES) {
    return requestTooLarge();
  }
  if (request.body === null) return request.signal.aborted ? unreadableBody() : null;

  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_AUTH_BODY_BYTES);
  let size = 0;
  let stopped: Response | undefined;
  function stopReading(response: Response): Response {
    if (stopped) return stopped;
    stopped = response;
    // Cancel settles a pending read without waiting for the underlying source to finish cleanup.
    void reader.cancel().catch(() => undefined);
    return response;
  }

  const onDisconnect = () => stopReading(unreadableBody());
  const signal = request.signal;
  signal.addEventListener('abort', onDisconnect, { once: true });
  const deadline = setTimeout(() => {
    stopReading(Response.json({ message: 'Request body timed out.', code: 'REQUEST_TIMEOUT' }, { status: 408 }));
  }, AUTH_BODY_READ_TIMEOUT_MS);
  try {
    if (signal.aborted) return onDisconnect();

    while (true) {
      const chunk = await reader.read();
      if (stopped) return stopped;
      if (chunk.done) return bytes.subarray(0, size);
      if (chunk.value.byteLength > MAX_AUTH_BODY_BYTES - size) {
        return stopReading(requestTooLarge());
      }
      bytes.set(chunk.value, size);
      size += chunk.value.byteLength;
    }
  } catch {
    return stopped ?? unreadableBody();
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', onDisconnect);
    reader.releaseLock();
  }
}

function readEmailFromBody(body: Uint8Array<ArrayBuffer> | null, headers: Headers): string | null {
  if (body === null || !headers.get('content-type')?.toLowerCase().includes('application/json')) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    if (isRecord(parsed) && typeof parsed.email === 'string') {
      const email = parsed.email.trim();
      if (email.length > 0 && email.length <= 254) {
        return email;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function blockedResponse(result: Extract<AuthRateLimitResult, { allowed: false }>): Response {
  const status = result.reason === 'limited' ? 429 : 503;
  const message =
    result.reason === 'limited'
      ? 'Too many requests. Please try again later.'
      : 'Service temporarily unavailable. Please try again shortly.';
  return Response.json(
    {
      message,
      code: result.reason === 'limited' ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE',
    },
    {
      status,
      headers: { 'Retry-After': String(result.retryAfterSeconds) },
    }
  );
}

export const GET = handlers.GET;

export async function POST(...[request, context]: PostArgs): PostResult {
  // Match the same decoded catch-all segments that the Neon handler uses.
  const { path } = await context.params;
  const authPath = '/api/auth/' + path.join('/');
  const endpoint = new URL(authPath, request.url).pathname.replace(/\/+$/, '').toLowerCase();
  // Block passwordless email-code sign-in without blocking sign-up verification.
  if (endpoint === '/api/auth/sign-in/email-otp') {
    return new Response(null, { status: 404 });
  }
  const kind = classifyAuthRoute(request.method, authPath);
  const visitorIp = kind === null ? 'unknown' : getClientIp(request.headers);
  // Email sign-in can use the account's own counter when an IP cannot be verified.
  // Keep the pre-read counter for other sign-in methods and for verified IPs.
  const useEmailFallback = kind === 'login' && visitorIp === 'unknown' &&
    path.length === 2 && path[0]?.toLowerCase() === 'sign-in' && path[1]?.toLowerCase() === 'email';
  if (kind !== null && !useEmailFallback) {
    const ip = await enforceAuthIpRateLimit(kind, visitorIp);
    if (!ip.allowed) return blockedResponse(ip);
  }

  const body = await readAuthBody(request);
  if (body instanceof Response) return body;
  if (request.signal.aborted) return unreadableBody();

  if (kind === 'login') {
    const challenge = await verifyLoginChallenge(request.headers.get(LOGIN_CHALLENGE_HEADER));
    if (challenge !== 'allowed') {
      const unavailable = challenge === 'unavailable';
      return Response.json({
        message: loginChallengeMessage(challenge),
        code: unavailable ? 'LOGIN_CHALLENGE_UNAVAILABLE' : 'LOGIN_CHALLENGE_REQUIRED',
      }, { status: unavailable ? 503 : 403 });
    }
  }

  if (kind === 'login' || kind === 'recovery') {
    const email = readEmailFromBody(body, request.headers);
    const limit = useEmailFallback
      ? await enforceLoginRateLimit({ ip: visitorIp, email })
      : await enforceAuthEmailRateLimit(kind, email);
    if (!limit.allowed) return blockedResponse(limit);
  }

  if (request.signal.aborted) return unreadableBody();

  // Replay the original bytes and preserve the URL and signal. The challenge is for this app only.
  const headers = new Headers(request.headers);
  headers.delete(LOGIN_CHALLENGE_HEADER);
  // Next wraps App Router requests in a proxy that Node cannot clone as a Request.
  return handlers.POST(new Request(request.url, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
  }), context);
}
