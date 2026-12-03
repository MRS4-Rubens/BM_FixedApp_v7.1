import { z } from 'zod';

export class E2eSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'E2eSafetyError';
  }
}

const booleanFromString = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', ''])])
  .transform((val): boolean => {
    if (typeof val === 'boolean') return val;
    return val === 'true' || val === '1';
  });

export const e2eEnvSchema = z.object({
  E2E_BASE_URL: z.string().url('E2E_BASE_URL must be a valid URL'),
  E2E_CONFIRM_STAGING: z.string(),
  E2E_FORBIDDEN_HOSTS: z.string().min(1, 'E2E_FORBIDDEN_HOSTS must not be empty'),
  E2E_DATABASE_URL: z.string().min(1, 'E2E_DATABASE_URL must not be empty'),
  E2E_DB_HOST_ALLOWLIST: z.string().min(1, 'E2E_DB_HOST_ALLOWLIST must not be empty'),
  E2E_FORBIDDEN_DB_HOSTS: z.string().min(1, 'E2E_FORBIDDEN_DB_HOSTS must not be empty'),
  // 'direct_db' is accepted as an alias of 'db'. LAUNCH-L5: the Mailosaur 'mailbox' mode was removed (sign-up now
  // confirms with a 6-digit code, and E2E marks the test address verified in the test database).
  E2E_VERIFY_MODE: z
    .enum(['db', 'direct_db'])
    .default('db')
    .transform((): 'db' => 'db'),
  E2E_EXPECT_VERIFICATION_REQUIRED: booleanFromString.default(true),
  E2E_ADMIN_EMAIL: z.string().email('E2E_ADMIN_EMAIL must be a valid email'),
  E2E_ADMIN_PASSWORD: z.string().min(8, 'E2E_ADMIN_PASSWORD must be at least 8 characters'),
  E2E_UPSTASH_REST_URL: z.string().optional(),
  E2E_UPSTASH_REST_TOKEN: z.string().optional(),
  E2E_UPSTASH_ALLOW_FLUSH: booleanFromString.default(false),
  E2E_UPSTASH_HOST_ALLOWLIST: z.string().optional(),
  E2E_UPDATE_A11Y_BASELINE: booleanFromString.default(false),
  E2E_EXPECT_ARCHIVAL: booleanFromString.default(false),
  E2E_STAGING_DATABASE_URL_UNPOOLED: z.string().optional(),
});

export type E2eEnv = z.infer<typeof e2eEnvSchema>;

function extractHostname(urlString: string, label: string): string {
  try {
    const parsed = new URL(urlString);
    return parsed.hostname.toLowerCase();
  } catch {
    throw new E2eSafetyError(`Malformed URL provided for ${label}.`);
  }
}

function parseCsv(csv: string): string[] {
  return csv
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function assertSafeTarget(env: E2eEnv): void {
  if (env.E2E_CONFIRM_STAGING !== 'yes-this-is-not-production') {
    throw new E2eSafetyError('Refusing to run: E2E_CONFIRM_STAGING is not set to the confirmation phrase.');
  }

  const host = extractHostname(env.E2E_BASE_URL, 'E2E_BASE_URL');
  const forbiddenHosts = parseCsv(env.E2E_FORBIDDEN_HOSTS);
  if (forbiddenHosts.includes(host)) {
    throw new E2eSafetyError(`Refusing to run against forbidden (production) host: ${host}`);
  }

  const dbHost = extractHostname(env.E2E_DATABASE_URL, 'E2E_DATABASE_URL');
  const forbiddenDbHosts = parseCsv(env.E2E_FORBIDDEN_DB_HOSTS);
  const allowlistDbHosts = parseCsv(env.E2E_DB_HOST_ALLOWLIST);

  if (forbiddenDbHosts.includes(dbHost) || !allowlistDbHosts.includes(dbHost)) {
    throw new E2eSafetyError('Refusing to run: database host is forbidden or not in E2E_DB_HOST_ALLOWLIST.');
  }

  if (env.E2E_STAGING_DATABASE_URL_UNPOOLED) {
    const unpooledDbHost = extractHostname(
      env.E2E_STAGING_DATABASE_URL_UNPOOLED,
      'E2E_STAGING_DATABASE_URL_UNPOOLED',
    );
    if (forbiddenDbHosts.includes(unpooledDbHost) || !allowlistDbHosts.includes(unpooledDbHost)) {
      throw new E2eSafetyError(
        'Refusing to run: unpooled database host is forbidden or not in E2E_DB_HOST_ALLOWLIST.',
      );
    }
  }

  if (env.E2E_UPSTASH_ALLOW_FLUSH && env.E2E_UPSTASH_REST_URL) {
    const upstashHost = extractHostname(env.E2E_UPSTASH_REST_URL, 'E2E_UPSTASH_REST_URL');
    // An empty or missing allowlist must never mean "any host" (CodeRabbit, PR #73).
    const allowedUpstash = parseCsv(env.E2E_UPSTASH_HOST_ALLOWLIST ?? '');
    if (allowedUpstash.length === 0 || !allowedUpstash.includes(upstashHost)) {
      throw new E2eSafetyError(
        'Refusing to run: flush is enabled but the Upstash host is not in a non-empty E2E_UPSTASH_HOST_ALLOWLIST.',
      );
    }
  }
}

const stagingDbUrlOptions = new Set(['sslmode', 'channel_binding', 'connect_timeout', 'application_name']);

function parseStagingDatabaseUrl(value: string, label: string) {
  try {
    const url = new URL(value);
    const database = decodeURI(url.pathname.slice(1));
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol)
      || !/^[a-z0-9.-]+$/i.test(url.hostname)
      || !database || database.includes('/') || database.includes('\0')
      || url.hash || url.port === '0' || /\s|%(?![0-9a-f]{2})/i.test(value)
    ) {
      throw new Error('Invalid database URL');
    }
    // PostgreSQL clients can honor query parameters such as host and port over the URL authority.
    for (const option of url.searchParams.keys()) {
      if (!stagingDbUrlOptions.has(option)) {
        throw new Error('Unsupported database URL option');
      }
    }
    return { url, database, port: url.port || '5432' };
  } catch {
    throw new E2eSafetyError(`Refusing to run: ${label} must be a PostgreSQL URL with a host, database and supported connection options.`);
  }
}

function directDatabaseHost(host: string): string {
  return host.toLowerCase().replace(/^([^.]+)-pooler(?=\.|$)/, '$1');
}

/** Validate the exact destination supplied to Drizzle; ordinary E2E runs can still use a pooled URL. */
export function getStagingMigrationUrl(env: E2eEnv): string {
  const configuredUrl = env.E2E_STAGING_DATABASE_URL_UNPOOLED?.trim();
  if (!configuredUrl) {
    throw new E2eSafetyError('Refusing to run: E2E_STAGING_DATABASE_URL_UNPOOLED is required for staging migrations.');
  }

  assertSafeTarget({ ...env, E2E_STAGING_DATABASE_URL_UNPOOLED: configuredUrl });
  const direct = parseStagingDatabaseUrl(configuredUrl, 'E2E_STAGING_DATABASE_URL_UNPOOLED');
  const staging = parseStagingDatabaseUrl(env.E2E_DATABASE_URL, 'E2E_DATABASE_URL');
  const directHost = direct.url.hostname.toLowerCase();
  if (directDatabaseHost(directHost) !== directHost) {
    throw new E2eSafetyError('Refusing to run: E2E_STAGING_DATABASE_URL_UNPOOLED must use a direct database host.');
  }
  if (parseCsv(env.E2E_FORBIDDEN_DB_HOSTS).map(directDatabaseHost).includes(directHost)) {
    throw new E2eSafetyError('Refusing to run: the direct database endpoint matches a forbidden database host.');
  }
  if (
    directHost !== directDatabaseHost(staging.url.hostname)
    || direct.database !== staging.database
    || direct.port !== staging.port
  ) {
    throw new E2eSafetyError('Refusing to run: the direct URL must match the E2E database endpoint, port and database name.');
  }

  // An explicit port prevents the child from inheriting a different default via PGPORT.
  direct.url.port = direct.port;
  return direct.url.toString();
}

/** Fail closed before the isolated workflow starts the app or connects to any database. */
export function assertIsolatedE2eTarget(
  env: E2eEnv,
  appDatabaseUrl?: string,
  authBaseUrl?: string,
  sharedDbHosts?: string,
): void {
  const sharedHosts = parseCsv(sharedDbHosts ?? '').map(directDatabaseHost);
  if (!sharedHosts.length) {
    throw new E2eSafetyError('Isolated E2E requires the shared staging host list so it can reject those hosts.');
  }
  const database = new URL(getStagingMigrationUrl(env));
  const host = database.hostname.toLowerCase();
  if (sharedHosts.includes(host)) {
    throw new E2eSafetyError('Isolated E2E must use a different database endpoint from shared staging.');
  }
  if (appDatabaseUrl !== env.E2E_DATABASE_URL) {
    throw new E2eSafetyError('Isolated E2E app and test runner database URLs must match.');
  }

  const [endpoint, ...domain] = host.split('.');
  const suffix = domain.join('.');
  const auth = authBaseUrl && URL.canParse(authBaseUrl) ? new URL(authBaseUrl) : null;
  // Neon Auth inserts the neonauth label between the database endpoint and its regional domain.
  if (
    !endpoint.startsWith('ep-') || !suffix.endsWith('.neon.tech')
    || !auth || auth.protocol !== 'https:' || auth.port || auth.username || auth.password || auth.search || auth.hash
    || ![`${endpoint}.neonauth.${suffix}`, `${endpoint}-auth.neonauth.${suffix}`].includes(auth.hostname)
    || auth.pathname !== `${database.pathname}/auth`
  ) {
    throw new E2eSafetyError('Isolated E2E Neon Auth must match the isolated database endpoint and database name.');
  }
}

export function loadE2eEnv(raw: Record<string, unknown> = process.env): E2eEnv {
  const result = e2eEnvSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new E2eSafetyError(`Invalid E2E environment configuration: ${issues}`);
  }
  return result.data;
}

