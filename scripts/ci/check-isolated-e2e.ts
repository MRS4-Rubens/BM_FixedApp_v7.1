import { assertIsolatedE2eTarget, loadE2eEnv } from '../../e2e/support/env';

assertIsolatedE2eTarget(
  loadE2eEnv(process.env),
  process.env.DATABASE_URL,
  process.env.NEON_AUTH_BASE_URL,
  process.env.E2E_SHARED_DB_HOSTS,
);
console.log('[isolated-e2e] The database and Neon Auth match the disposable CI target.');
