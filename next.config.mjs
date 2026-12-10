import { withSentryConfig } from "@sentry/nextjs/config";
import { buildSecurityHeaderRules } from "./config/security-headers.mjs";
import { SERVER_ACTION_MAX_BODY_BYTES } from "./config/server-action-limits.mjs";

/** @type {import('next').NextConfig} */
// LAUNCH-L2: Render sets the Sentry release commit at build time.
const releaseName = process.env.RENDER_GIT_COMMIT ?? '';
const loginChallengeEnabled = Boolean(process.env.NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY?.trim());

if (process.env.RENDER === 'true' &&
    (!loginChallengeEnabled || !process.env.LOGIN_TURNSTILE_SECRET_KEY?.trim())) {
  throw new Error('Render sign-in requires NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY and LOGIN_TURNSTILE_SECRET_KEY.');
}

const STATIC_ASSET_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
const STATIC_ASSET_SOURCES = [
  '/branding/:path*',
  '/icon.svg',
  '/app-icon-192.png',
  '/app-icon-512.png',
  '/apple-icon.png',
  '/icon-dark-32x32.png',
  '/icon-light-32x32.png',
  '/favicon.ico',
];

const nextConfig = {
  // Inlined into browser code so client-side Sentry events carry the same release as the server.
  env: { NEXT_PUBLIC_SENTRY_RELEASE: releaseName },
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  logging: {
    // Reset callbacks and invitation requests can carry a credential in the URL.
    incomingRequests: {
      ignore: [/^\/(?:api\/auth\/)?reset-password(?:[/?]|$)/, /^\/invite(?:[/?]|$)/],
    },
  },
  experimental: {
    serverActions: {
      bodySizeLimit: SERVER_ACTION_MAX_BODY_BYTES,
    },
  },
  poweredByHeader: false, // SEC-001: do not advertise the framework
  async headers() {
    // Config files are the only place allowed to read process.env directly (ARCH-002 exception).
    const securityRules = buildSecurityHeaderRules({
      isProduction: process.env.NODE_ENV === 'production',
      sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      storageEndpoint: process.env.IDRIVE_E2_ENDPOINT,
      loginChallengeEnabled,
    });
    const staticAssetRules = STATIC_ASSET_SOURCES.map((source) => ({
      source,
      headers: [{ key: 'Cache-Control', value: STATIC_ASSET_CACHE_CONTROL }],
    }));
    return [...securityRules, ...staticAssetRules];
  },
};

const sentryOrg = process.env.SENTRY_ORG;
const sentryProject = process.env.SENTRY_PROJECT;
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;

if (process.env.RENDER === 'true' && (!sentryOrg || !sentryProject || !sentryAuthToken)) {
  console.warn('[sentry] SENTRY_ORG / SENTRY_PROJECT / SENTRY_AUTH_TOKEN missing: source maps will NOT be uploaded');
}

export default withSentryConfig(nextConfig, {
  org: sentryOrg,
  project: sentryProject,
  authToken: sentryAuthToken,
  ...(releaseName ? { release: { name: releaseName } } : {}),
  silent: !process.env.CI,
  widenClientFileUpload: true,
});
