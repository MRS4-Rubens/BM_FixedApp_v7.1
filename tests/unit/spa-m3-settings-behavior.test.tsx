// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Bell } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsSidePanel } from '@/components/app/settings/settings-side-panel';
import { SettingsClient } from '@/components/app/settings/settings-client';
import { TeamTab } from '@/components/app/settings/team-tab/team-tab';

const getTeam = vi.hoisted(() => vi.fn());
vi.mock('@/lib/actions/team/get-team', () => ({ getTeam }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/app/settings/business-profile-form', () => ({
  BusinessProfileForm: () => {
    const [celebrating, setCelebrating] = useState(false);
    return (
      <>
        <button onClick={() => setCelebrating(true)}>Complete first profile</button>
        {celebrating && <div role="status" aria-label="Profile celebration">Business Profile Created!</div>}
      </>
    );
  },
}));
vi.mock('@/components/app/settings/invoice-settings-form', () => ({ InvoiceSettingsForm: () => null }));
vi.mock('@/components/app/settings/logo-upload-card', () => ({ LogoUploadCard: () => null }));
vi.mock('@/components/app/settings/team-tab/seat-summary', () => ({ SeatSummary: () => null }));
vi.mock('@/components/app/settings/team-tab/invite-form', () => ({ InviteForm: () => null }));
vi.mock('@/components/app/settings/team-tab/invite-link-panel', () => ({ InviteLinkPanel: () => null }));
vi.mock('@/components/app/settings/team-tab/members-list', () => ({ MembersList: () => null }));
vi.mock('@/components/app/settings/team-tab/role-guide', () => ({ RoleGuide: () => null }));
vi.mock('@/components/app/settings/team-tab/pending-invites', () => ({
  PendingInvites: ({ invites }: { invites: unknown[] }) => <h3>Pending Invitations ({invites.length})</h3>,
}));

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  getTeam.mockReset();
});

describe('SPA-M3 Settings behavior', () => {
  it('keeps the Business Profile form mounted on its first business link and resets it on later scope changes', async () => {
    const renderSettings = async (businessId: string | null) => {
      await act(async () => root.render(
        <SettingsClient accountId="test-owner" businessId={businessId} business={null}
          currentFyLabel="2026-27" nowMs={0} userRole="owner" />,
      ));
    };
    const profileButton = () => [...host.querySelectorAll('button')].find(
      (button) => button.textContent === 'Complete first profile',
    )!;

    await renderSettings(null);
    const initialButton = profileButton();
    await act(async () => initialButton.click());
    await renderSettings('first-business');
    expect(profileButton()).toBe(initialButton);
    const celebration = () => host.querySelector('[aria-label="Profile celebration"]');
    expect(celebration()?.textContent).toBe('Business Profile Created!');

    await renderSettings('other-business');
    const secondButton = profileButton();
    expect(secondButton).not.toBe(initialButton);
    expect(celebration()).toBeNull();

    await renderSettings(null);
    expect(profileButton()).not.toBe(secondButton);
  });

  it('refreshes a heading after text-only changes and measures a scroll burst once per frame', async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));

    const content = document.createElement('div');
    content.innerHTML = '<section><header><div><span class="rounded-full">3</span><h3>Pending Invitations (1)</h3></div></header></section>' +
      '<section><header><div><span class="rounded-full">4</span><h3>Visible section</h3></div></header></section>' +
      '<section hidden><header><div><span class="rounded-full">5</span><h3>Hidden section</h3></div></header></section>';
    document.body.append(content);
    const heading = content.querySelector('h3')!;
    const section = content.querySelector('section')!;
    const measure = vi.spyOn(section, 'getBoundingClientRect');
    const jump = vi.fn();
    section.scrollIntoView = jump;
    const flushFrame = async () => {
      const callbacks = [...frames.values()];
      frames.clear();
      await act(async () => callbacks.forEach((callback) => callback(0)));
    };
    await act(async () => root.render(
      <SettingsSidePanel groups={[]} visibleItems={[]} active="team" icons={{ team: Bell }}
        onSelect={() => undefined} contentRef={{ current: content }} saveFormId={null}
        dirty={false} saveState="idle" />,
    ));
    await flushFrame();
    expect(host.querySelector('[title="Pending Invitations (1)"]')).not.toBeNull();
    expect(host.querySelector('[title="Hidden section"]')).toBeNull();

    await act(async () => { (heading.firstChild as Text).data = 'Pending Invitations (2)'; });
    await flushFrame();
    const jumpButton = host.querySelector('[title="Pending Invitations (2)"]')?.closest('button');
    expect(jumpButton).toBeDefined();
    jumpButton?.click();
    expect(jump).toHaveBeenCalledOnce();

    measure.mockClear();
    for (let index = 0; index < 5; index++) content.dispatchEvent(new Event('scroll'));
    expect(measure).not.toHaveBeenCalled();
    await flushFrame();
    expect(measure).toHaveBeenCalledOnce();
  });

  it('keeps the Team view mounted, refreshes it on return, and shows a reload error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    getTeam.mockResolvedValueOnce({ success: true, data: { invites: [{}] } })
      .mockResolvedValueOnce({ success: true, data: { invites: [] } })
      .mockResolvedValueOnce({ success: false, error: { message: 'Team data unavailable' } });
    const renderTeam = async (isActive: boolean) => {
      await act(async () => root.render(<TeamTab isActive={isActive} />));
      await act(async () => vi.runOnlyPendingTimersAsync());
    };

    await renderTeam(true);
    expect(getTeam).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Pending Invitations (1)');
    await renderTeam(false);
    expect(getTeam).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Pending Invitations (1)');
    await renderTeam(true);
    expect(getTeam).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Pending Invitations (0)');
    await renderTeam(false);
    await renderTeam(true);
    expect(host.textContent).toContain('Team data unavailable');
    expect(host.textContent).not.toContain('Pending Invitations (0)');
  });
});
