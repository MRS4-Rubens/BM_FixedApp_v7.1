'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Users, AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getTeam } from '@/lib/actions/team/get-team';
import { SeatSummary } from './seat-summary';
import { InviteForm } from './invite-form';
import { InviteLinkPanel } from './invite-link-panel';
import { MembersList } from './members-list';
import { PendingInvites } from './pending-invites';
import { RoleGuide } from './role-guide';
import type { TeamData, InviteLinkResult } from './types';

export interface TeamTabProps {
  onSwitchTab?: (tab: string) => void;
  businessName?: string;
  initialData?: TeamData | null;
  isActive?: boolean;
}

export function TeamTab({
  onSwitchTab,
  businessName = 'your business',
  initialData = null,
  isActive = true,
}: TeamTabProps) {
  const router = useRouter();
  const [data, setData] = useState<TeamData | null>(initialData);
  const [isLoading, setIsLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [activeInviteResult, setActiveInviteResult] = useState<InviteLinkResult | null>(null);
  const [activeInviteRole, setActiveInviteRole] = useState<'staff' | 'accountant'>('staff');
  const loadId = useRef(0);

  const fetchTeam = useCallback(async () => {
    const requestId = ++loadId.current;
    setIsLoading(true);
    setError(null);
    try {
      const res = await getTeam({});
      if (requestId !== loadId.current) return;
      if (res.success) {
        setData(res.data);
      } else {
        setError(res.error.message);
      }
    } catch (err: unknown) {
      if (requestId === loadId.current) {
        setError(err instanceof Error ? err.message : 'Failed to load team data.');
      }
    } finally {
      if (requestId === loadId.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive || initialData) return;
    // Invite acceptance, expiry and plan changes can happen while this tab is hidden.
    const start = setTimeout(() => void fetchTeam(), 0);
    return () => {
      clearTimeout(start);
      loadId.current += 1;
    };
  }, [fetchTeam, initialData, isActive]);

  const handleMutationSuccess = useCallback(async () => {
    await fetchTeam();
    router.refresh();
  }, [fetchTeam, router]);

  const handleInviteSuccess = (result: InviteLinkResult, role?: 'staff' | 'accountant') => {
    setActiveInviteResult(result);
    setActiveInviteRole(role || 'staff');
    handleMutationSuccess();
  };

  const handleResendSuccess = (result: InviteLinkResult, role?: 'staff' | 'accountant') => {
    setActiveInviteResult(result);
    setActiveInviteRole(role || 'staff');
    handleMutationSuccess();
  };

  if (isLoading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-28 rounded-xl bg-muted/50 border border-border" />
        <div className="h-32 rounded-xl bg-muted/50 border border-border" />
        <div className="h-44 rounded-xl bg-muted/50 border border-border" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-destructive/20 bg-destructive/10 p-6 text-center space-y-3">
        <AlertCircle className="size-8 text-destructive mx-auto" />
        <div>
          <h3 className="text-sm font-bold text-foreground">Failed to load team</h3>
          <p className="text-xs text-muted-foreground mt-1">{error}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={fetchTeam}
          className="gap-1.5 font-bold text-xs"
        >
          <RefreshCw className="size-3.5" />
          <span>Retry</span>
        </Button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Users className="size-5 text-foreground shrink-0" aria-hidden="true" />
          <h2 className="text-xl font-bold font-heading text-foreground uppercase">Users &amp; Roles</h2>
        </div>
        <p className="text-sm font-semibold text-muted-foreground">
          Manage team members, invitations, and role assignments for your business.
        </p>
      </div>

      {/* One card owns both capacity and the member list. */}
      <section aria-label="Team overview" className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5 shadow-xs space-y-4">
        <SeatSummary seats={data.seats} onSwitchTab={onSwitchTab} embedded />
        <div className="min-w-0 border-t border-[oklch(0.82_0.015_255)] pt-1">
          <MembersList
            members={data.members}
            canInviteAccountant={data.canInviteAccountant}
            onMemberRemoved={handleMutationSuccess}
            onRoleChanged={handleMutationSuccess}
            embedded
          />
        </div>
      </section>

      {/* 2. Invite Form */}
      <InviteForm
        canInvite={data.canInvite}
        cannotInviteReason={data.cannotInviteReason}
        cannotInviteCode={data.cannotInviteCode}
        canInviteAccountant={data.canInviteAccountant}
        onInviteSuccess={handleInviteSuccess}
        onSwitchTab={onSwitchTab}
      />

      {/* 3. Invite Link Panel (shown after send / resend) */}
      {activeInviteResult && (
        <InviteLinkPanel
          result={activeInviteResult}
          businessName={businessName}
          role={activeInviteRole}
          onDone={() => setActiveInviteResult(null)}
        />
      )}

      {/* 5. Pending Invites */}
      <PendingInvites
        invites={data.invites}
        onResendSuccess={handleResendSuccess}
        onInviteRevoked={handleMutationSuccess}
      />

      {/* 6. Role Permissions Guide */}
      <RoleGuide />
    </div>
  );
}
