import { redirectToAuthModal, type AuthRedirectSearchParams } from '@/lib/auth/auth-redirect';

export default async function SignupPage({
  searchParams,
}: {
  searchParams?: Promise<AuthRedirectSearchParams>;
}) {
  await redirectToAuthModal('signup', searchParams);
}
