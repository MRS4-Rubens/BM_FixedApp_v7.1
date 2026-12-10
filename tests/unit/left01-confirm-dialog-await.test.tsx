// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerActions } from '@/components/app/customers/customer-actions';
import { LogoUploadCard } from '@/components/app/settings/logo-upload-card';
import { MembersList } from '@/components/app/settings/team-tab/members-list';
import { PendingInvites } from '@/components/app/settings/team-tab/pending-invites';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useClaimActions } from '@/app/(admin)/admin/admin-console/use-claim-actions';
import { SERVER_UNREACHABLE_MESSAGE } from '@/lib/actions/_shared/client-errors';
import { removeBusinessLogo } from '@/lib/actions/business/remove-logo';
import { deactivateCustomer } from '@/lib/actions/customers/deactivate-customer';
import { processSubscriptionClaim } from '@/lib/actions/subscriptions/process-request';
import { changeTeamMemberRole } from '@/lib/actions/team/change-team-member-role';
import { removeTeamMember } from '@/lib/actions/team/remove-team-member';
import { revokeTeamInvite } from '@/lib/actions/team/revoke-team-invite';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/app/current-user-role', () => ({
  useCanEdit: () => true,
  roleLabel: (role: string) => role,
}));
vi.mock('@/components/app/subscription/upgrade-prompt-modal', () => ({
  UpgradePromptModal: () => null,
}));
vi.mock('@/lib/subscriptions/entitlements', () => ({
  canUploadBusinessLogo: () => ({ allowed: true }),
}));
vi.mock('@/lib/actions/team/remove-team-member', () => ({ removeTeamMember: vi.fn() }));
vi.mock('@/lib/actions/team/change-team-member-role', () => ({ changeTeamMemberRole: vi.fn() }));
vi.mock('@/lib/actions/team/resend-team-invite', () => ({ resendTeamInvite: vi.fn() }));
vi.mock('@/lib/actions/team/revoke-team-invite', () => ({ revokeTeamInvite: vi.fn() }));
vi.mock('@/lib/actions/business/upload-logo', () => ({ uploadBusinessLogo: vi.fn() }));
vi.mock('@/lib/actions/business/remove-logo', () => ({ removeBusinessLogo: vi.fn() }));
vi.mock('@/lib/actions/customers/deactivate-customer', () => ({ deactivateCustomer: vi.fn() }));
vi.mock('@/lib/actions/customers/reactivate-customer', () => ({ reactivateCustomer: vi.fn() }));
vi.mock('@/lib/actions/subscriptions/process-request', () => ({ processSubscriptionClaim: vi.fn() }));

function ClaimApproveHarness() {
  const claims = useClaimActions();
  return (
    <div>
      <button type="button" onClick={() => claims.handleApprove('req-1')}>
        Approve Claim
      </button>
      {claims.claimActionError && <p role="alert">{claims.claimActionError}</p>}
      <ConfirmDialog
        open={Boolean(claims.approvingClaimId)}
        onOpenChange={(open) => {
          if (!open && !claims.isPending) claims.setApprovingClaimId(null);
        }}
        title="Approve payment claim?"
        description="Approve this claim?"
        confirmLabel="Approve claim"
        onConfirm={claims.handleConfirmApprove}
      />
    </div>
  );
}

describe('LEFT-01 ConfirmDialog await and error handling', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.resetAllMocks();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function button(scope: ParentNode, label: string) {
    const result = Array.from(scope.querySelectorAll('button'))
      .find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label);
    expect(result, label).toBeDefined();
    return result!;
  }

  async function assertPendingAndReject(
    page: ReactNode,
    openTrigger: () => void,
    confirmLabel: string,
    action: ReturnType<typeof vi.fn>,
    expectedError: string,
  ) {
    let reject!: (err: Error) => void;
    action.mockReturnValue(new Promise((_, rej) => { reject = rej; }));
    await act(async () => root.render(page));
    await act(async () => openTrigger());

    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    const submit = button(dialog!, confirmLabel);
    await act(async () => submit.click());

    expect(document.querySelector('[role="alertdialog"]')).toBe(dialog);
    expect(submit.disabled).toBe(true);
    expect(button(dialog!, 'Cancel').disabled).toBe(true);
    await act(async () => submit.click());
    expect(action).toHaveBeenCalledTimes(1);

    await act(async () => reject(new Error('Network down')));
    expect(document.querySelector('[role="alertdialog"]:not([data-closed])')).toBeNull();
    expect(container.textContent).toContain(expectedError);
  }

  it('keeps MembersList Remove dialog busy and handles network failure', async () => {
    const member = {
      id: 'user-2',
      name: 'Alice',
      email: 'alice@example.test',
      role: 'staff' as const,
      createdAt: '2026-01-01T00:00:00Z',
      isYou: false,
    };
    await assertPendingAndReject(
      <MembersList members={[member]} onMemberRemoved={vi.fn()} />,
      () => button(container, 'Remove Alice').click(),
      'Remove member',
      vi.mocked(removeTeamMember),
      SERVER_UNREACHABLE_MESSAGE,
    );
  });

  it('keeps MembersList Role Change dialog busy and handles network failure', async () => {
    const member = {
      id: 'user-2',
      name: 'Alice',
      email: 'alice@example.test',
      role: 'staff' as const,
      createdAt: '2026-01-01T00:00:00Z',
      isYou: false,
    };
    await assertPendingAndReject(
      <MembersList members={[member]} canInviteAccountant onMemberRemoved={vi.fn()} />,
      () => {
        const select = container.querySelector('select')!;
        select.value = 'accountant';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      },
      'Change role',
      vi.mocked(changeTeamMemberRole),
      SERVER_UNREACHABLE_MESSAGE,
    );
  });

  it('keeps PendingInvites Cancel dialog busy and handles network failure', async () => {
    const invite = {
      id: 'inv-1',
      email: 'bob@example.test',
      role: 'staff' as const,
      expiresAt: '2026-12-31T00:00:00Z',
      sentAt: '2026-01-01T00:00:00Z',
      isExpired: false,
    };
    await assertPendingAndReject(
      <PendingInvites invites={[invite]} onResendSuccess={vi.fn()} onInviteRevoked={vi.fn()} />,
      () => button(container, 'Cancel').click(),
      'Cancel invite',
      vi.mocked(revokeTeamInvite),
      SERVER_UNREACHABLE_MESSAGE,
    );
  });

  it('keeps LogoUploadCard Remove dialog busy and handles network failure', async () => {
    await assertPendingAndReject(
      <LogoUploadCard
        business={{
          id: 'biz-1',
          legal_name: 'Test Biz',
          logo_storage_key: 'logos/biz-1/logo.png',
        }}
      />,
      () => button(container, 'Remove Logo').click(),
      'Remove logo',
      vi.mocked(removeBusinessLogo),
      'Network down',
    );
  });

  it('keeps CustomerActions dialog busy and handles network failure', async () => {
    await assertPendingAndReject(
      <CustomerActions customerId="cust-1" isActive />,
      () => button(container, 'Deactivate').click(),
      'Deactivate',
      vi.mocked(deactivateCustomer),
      SERVER_UNREACHABLE_MESSAGE,
    );
  });

  it('keeps useClaimActions Approve dialog busy and handles network failure', async () => {
    await assertPendingAndReject(
      <ClaimApproveHarness />,
      () => button(container, 'Approve Claim').click(),
      'Approve claim',
      vi.mocked(processSubscriptionClaim),
      SERVER_UNREACHABLE_MESSAGE,
    );
  });
});
