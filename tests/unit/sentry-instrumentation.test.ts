import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import * as Sentry from '@sentry/nextjs';
import { withSentryConfig } from '@sentry/nextjs/config';

vi.mock('@sentry/nextjs', () => ({
  init: vi.fn(),
  captureRequestError: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
  captureException: vi.fn(),
  flush: vi.fn().mockResolvedValue(true),
  getClient: vi.fn(),
}));

vi.mock('@/lib/env-boot', () => ({
  runBootEnvCheck: vi.fn(),
}));

vi.mock('@sentry/nextjs/config', () => ({
  withSentryConfig: vi.fn((config) => config),
}));

describe('instrumentation.ts (ARCH-005)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('exports onRequestError which matches Sentry.captureRequestError', async () => {
    const instrumentation = await import('@/instrumentation');
    expect(instrumentation.onRequestError).toBe(Sentry.captureRequestError);
  });

  it('initializes Sentry for nodejs runtime with environment, release, runtime tag, and beforeSend', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('SENTRY_DSN', 'https://validKey@o0.ingest.sentry.io/9999');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_ENVIRONMENT', 'production');
    vi.stubEnv('RENDER_GIT_COMMIT', 'release-sha-commit-999');

    const { register } = await import('@/instrumentation');
    await register();

    expect(Sentry.init).toHaveBeenCalledTimes(1);
    const initCall = (Sentry.init as unknown as Mock).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(initCall).toBeDefined();
    expect(initCall.dsn).toBe('https://validKey@o0.ingest.sentry.io/9999');
    expect(initCall.environment).toBe('production');
    expect(initCall.release).toBe('release-sha-commit-999');
    expect(initCall.sendDefaultPii).toBe(false);
    expect(initCall.initialScope).toEqual({ tags: { runtime: 'nodejs' } });
    expect(typeof initCall.beforeSend).toBe('function');
    expect(typeof initCall.beforeSendTransaction).toBe('function');

    // Verify beforeSend scrubs sensitive payload
    const beforeSendFn = initCall.beforeSend as (event: Record<string, unknown>) => Record<string, unknown> | null;
    const testEvent = {
      extra: {
        gstin: '27AAAAA0000A1Z5',
        safe: 'kept',
      },
    };
    const scrubbed = beforeSendFn(testEvent);
    expect(scrubbed).not.toBeNull();
    const scrubbedExtra = scrubbed?.extra as Record<string, unknown>;
    expect(scrubbedExtra.gstin).toBe('[redacted]');
    expect(scrubbedExtra.safe).toBe('kept');
  });

  it('does not initialize Sentry when no DSN is provided', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('SENTRY_DSN', '');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');

    const { register } = await import('@/instrumentation');
    await register();

    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('tags runtime: edge when running in edge runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    vi.stubEnv('SENTRY_DSN', 'https://validKey@o0.ingest.sentry.io/9999');

    const { register } = await import('@/instrumentation');
    await register();

    expect(Sentry.init).toHaveBeenCalledTimes(1);
    const initCall = (Sentry.init as unknown as Mock).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(initCall).toBeDefined();
    expect(initCall.initialScope).toEqual({ tags: { runtime: 'edge' } });
  });

  it('initializes the browser with the public Render release and environment', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://validKey@o0.ingest.sentry.io/9999');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_ENVIRONMENT', 'test');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_RELEASE', 'render-build-commit');
    vi.stubEnv('RENDER_GIT_COMMIT', undefined);

    const client = await import('@/instrumentation-client');

    expect(Sentry.init).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      dsn: 'https://validKey@o0.ingest.sentry.io/9999',
      environment: 'test',
      release: 'render-build-commit',
      sendDefaultPii: false,
    }));
    expect(client.onRouterTransitionStart).toBe(Sentry.captureRouterTransitionStart);
  });

  it('uses the same Render build commit for source maps and browser events', async () => {
    vi.stubEnv('RENDER', 'true');
    vi.stubEnv('RENDER_GIT_COMMIT', 'render-build-commit');
    vi.stubEnv('NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY', 'dummy-site-key');
    vi.stubEnv('LOGIN_TURNSTILE_SECRET_KEY', 'dummy-secret-key');
    vi.stubEnv('SENTRY_ORG', 'test-org');
    vi.stubEnv('SENTRY_PROJECT', 'test-project');
    vi.stubEnv('SENTRY_AUTH_TOKEN', 'dummy-test-token');

    await import('../../next.config.mjs');

    expect(withSentryConfig).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ env: { NEXT_PUBLIC_SENTRY_RELEASE: 'render-build-commit' } }),
      expect.objectContaining({ release: { name: 'render-build-commit' } }),
    );
  });

  it('blocks a Render build that cannot run the login challenge', async () => {
    vi.stubEnv('RENDER', 'true');
    vi.stubEnv('NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY', undefined);
    vi.stubEnv('LOGIN_TURNSTILE_SECRET_KEY', undefined);

    await expect(import('../../next.config.mjs')).rejects.toThrow('Render sign-in requires');
    expect(withSentryConfig).not.toHaveBeenCalled();
  });
});

