import { auth } from '@/lib/auth/server';
import { classifyAuthRoute } from '@/lib/auth/auth-path';
import {
  enforceAuthEmailRateLimit,
  enforceAuthIpRateLimit,
  type AuthRateLimitResult,
} from '@/lib/auth/auth-rate-limit';
import { getClientIp } from '@/lib/rate-limit/upstash';

// All Neon Auth API calls (sign-in, sign-up, session refresh, …) are served by this single catch-all.
// AUTH-002: state-changing auth calls are rate-limited HERE (the identity boundary), not only in the UI Server Actions.
const handlers = auth.handler();
type PostArgs = Parameters<(typeof handlers)['POST']>;
type PostResult = ReturnType<(typeof handlers)['POST']>;

const MAX_AUTH_BODY_BYTES = 16 * 1024;
const AUTH_BODY_READ_TIMEOUT_MS = 15_000;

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
  const kind = classifyAuthRoute(request.method, '/api/auth/' + path.join('/'));
  if (kind !== null) {
    const ip = await enforceAuthIpRateLimit(kind, getClientIp(request.headers));
    if (!ip.allowed) return blockedResponse(ip);
  }

  const body = await readAuthBody(request);
  if (body instanceof Response) return body;

  if (kind === 'login' || kind === 'recovery') {
    const email = await enforceAuthEmailRateLimit(kind, readEmailFromBody(body, request.headers));
    if (!email.allowed) return blockedResponse(email);
  }

  if (request.signal.aborted) return unreadableBody();

  // Replay the original bytes and preserve the URL, headers and cancellation signal.
  return handlers.POST(body === null ? request : new Request(request, { body }), context);
}
