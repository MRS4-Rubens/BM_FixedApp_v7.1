/**
 * HTTP headers every E2E browser context sends. Used by playwright.config.ts, the global setup and any spec that
 * opens its own browser context.
 *
 * The CI runner starts the app on loopback, so no additional headers are currently required.
 */
export function e2eExtraHttpHeaders(): Record<string, string> {
  return {};
}
