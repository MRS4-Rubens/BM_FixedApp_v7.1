import { redirect } from 'next/navigation';
import { INVITE_PATH } from '@/lib/team/invite-format';

export default function LegacyInvitePage() {
  redirect(INVITE_PATH);
}
