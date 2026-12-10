import { redirectToAuthModal, type AuthRedirectSearchParams } from '@/lib/auth/auth-redirect';

export default async function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<AuthRedirectSearchParams>;
}) {
  await redirectToAuthModal('login', searchParams);
}
