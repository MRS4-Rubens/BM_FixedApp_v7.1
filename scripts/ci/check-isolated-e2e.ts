import { assertIsolatedE2eTarget, E2eSafetyError, loadE2eEnv } from '../../e2e/support/env';
import { signupFormSchema } from '../../lib/validations/auth';

const env = loadE2eEnv(process.env);
assertIsolatedE2eTarget(
  env,
  process.env.DATABASE_URL,
  process.env.NEON_AUTH_BASE_URL,
  process.env.E2E_SHARED_DB_HOSTS,
);
const adminSignup = signupFormSchema.safeParse({
  ownerName: 'Platform Super Admin',
  email: env.E2E_ADMIN_EMAIL,
  password: env.E2E_ADMIN_PASSWORD,
  confirmPassword: env.E2E_ADMIN_PASSWORD,
});
if (!adminSignup.success) {
  throw new E2eSafetyError('Disposable E2E admin credentials do not meet the application signup policy. Check the isolated admin email and password secrets.');
}
console.log('[isolated-e2e] The database and Neon Auth match the disposable CI target.');
