import { test, expect, type Locator } from '@playwright/test';
import * as path from 'path';
import { z } from 'zod';
import { loadE2eEnv } from '../support/env';
import { e2eExtraHttpHeaders } from '../support/http-headers';
import { gotoApp, waitForAppUrl } from '../support/navigation';
import { markEmailVerified, queryRows } from '../support/db';
import { generateRunId, generateTestPassword } from '../support/identity';
import { resetAuthRateLimits } from '../support/rate-limits';
import { AuthModal } from '../pages/AuthModal';
import { TeamSettingsPage } from '../pages/TeamSettingsPage';

test.describe.configure({ mode: 'serial' });

/**
 * Feature A (team members): the journey owner (Essentials, 3 seats after 01-journey) invites a brand-new person,
 * who signs up through the invite link, joins as staff, sees the staff view, and loses access when removed.
 */
test.describe('08 - Team Collaboration & Staff Role Boundary', () => {
  const userAuthFile = path.resolve(process.cwd(), 'e2e/.auth/user.json');

  test('owner invites staff, staff joins, verifies staff permissions, owner removes staff', async ({ browser }) => {
    const env = loadE2eEnv(process.env);
    const indexes = await queryRows(
      "SELECT indisvalid AS valid FROM pg_index WHERE indexrelid = to_regclass($1)",
      ['public.business_invitations_pending_email_expiry_idx'],
      z.object({ valid: z.boolean() }),
      env,
    );
    expect(indexes).toEqual([{ valid: true }]);
    // One extra sign-up in this run: free the auth limiter first (guarded: only when E2E_UPSTASH_ALLOW_FLUSH=true).
    await resetAuthRateLimits(env);

    const runId = generateRunId();
    const staffEmail = `e2e+${runId}-staff@example.test`;
    const staffPassword = generateTestPassword();
    const staffName = `Staff ${runId.slice(-6)}`;

    // ── 1. Owner: invite ──────────────────────────────────────────────────────
    const ownerContext = await browser.newContext({
      extraHTTPHeaders: e2eExtraHttpHeaders(),
      storageState: userAuthFile,
      baseURL: env.E2E_BASE_URL,
    });
    const ownerPage = await ownerContext.newPage();
    const teamSettings = new TeamSettingsPage(ownerPage);
    await teamSettings.goto();
    const inviteUrl = await teamSettings.sendInvite(staffEmail);
    expect(inviteUrl).toBe(new URL('/invite', inviteUrl).href);
    const invitePath = new URL(inviteUrl).pathname;

    // ── 2. New person: open link, sign up, (verify), join ────────────────────
    const staffContext = await browser.newContext({
      extraHTTPHeaders: e2eExtraHttpHeaders(),
      baseURL: env.E2E_BASE_URL,
    });
    const staffPage = await staffContext.newPage();
    const authModal = new AuthModal(staffPage);

    const legacyCookie = {
      name: 'bm_pending_invite',
      value: 'legacy-placeholder',
      domain: new URL(inviteUrl).hostname,
      path: '/',
      httpOnly: true,
    };

    for (const path of [invitePath, invitePath + '/legacy-placeholder/continue']) {
      await staffContext.addCookies([legacyCookie]);
      await gotoApp(staffPage, path);
      await expect(staffPage).toHaveURL(/\/invite$/);
      expect((await staffContext.cookies()).some(({ name }) => name === legacyCookie.name)).toBe(false);
    }

    await staffContext.addCookies([legacyCookie]);
    const legacyResponse = await gotoApp(staffPage, invitePath + '/legacy-placeholder');
    expect((await staffContext.cookies()).some(({ name }) => name === legacyCookie.name)).toBe(false);
    await expect(staffPage).toHaveURL(/\/invite$/);
    expect(legacyResponse?.headers()['referrer-policy']).toBe('no-referrer');
    expect(legacyResponse?.headers()['cache-control']).toContain('no-store');
    await expect(staffPage.getByRole('heading', { name: 'Team invitations' })).toBeVisible({ timeout: 15_000 });
    await staffContext.addCookies([legacyCookie]);
    await staffPage.getByRole('link', { name: 'Create account' }).click();
    await expect(authModal.modalDialog).toBeVisible({ timeout: 15_000 });
    const authCookies = await staffContext.cookies();
    expect(authCookies.some(({ name }) => name === legacyCookie.name)).toBe(false);
    expect(authCookies.find(({ name }) => name === 'bm_invite_return')?.value).toBe('open');
    await authModal.fillSignup({ ownerName: staffName, email: staffEmail, password: staffPassword });
    await authModal.submitSignup();

    if (env.E2E_EXPECT_VERIFICATION_REQUIRED) {
      await authModal.expectVerificationNotice();
      if (env.E2E_VERIFY_MODE === 'db') {
        await markEmailVerified(staffEmail, env);
      }
      await authModal.openLogin();
      await authModal.fillLogin(staffEmail, staffPassword);
      await authModal.submitLogin();
    }

    // Login / sign-up must return to the remembered invite, not the dashboard.
    await waitForAppUrl(staffPage, /\/invite$/, 30_000);
    await staffPage.getByRole('button', { name: /^Join / }).click();
    await waitForAppUrl(staffPage, /\/dashboard/, 30_000);

    // ── 3. Staff view ────────────────────────────────────────────────────────
    await gotoApp(staffPage, '/settings');
    await waitForAppUrl(staffPage, /\/settings/, 20_000);
    await expect(staffPage.getByText('Only the business owner can change these details.')).toBeVisible({ timeout: 15_000 });
    await expect(staffPage.locator('input[name="legal_name"]')).toBeDisabled();
    for (const hiddenTab of ['Users & Roles', 'Billing & Usage', 'General']) {
      await expect(staffPage.getByRole('button', { name: hiddenTab, exact: true })).toHaveCount(0);
    }
    await expect(staffPage.getByText('Team member', { exact: true }).first()).toBeAttached();

    // A staff member cannot open the owner-only checkout either.
    await gotoApp(staffPage, '/checkout');
    await waitForAppUrl(staffPage, /\/dashboard/, 20_000);

    async function signOutAndRequireLogin(button: Locator) {
      const [response] = await Promise.all([
        staffPage.waitForResponse((candidate) =>
          new URL(candidate.url()).pathname === '/api/auth/sign-out' &&
          candidate.request().method() === 'POST',
        ),
        button.click(),
      ]);
      expect(response.ok()).toBe(true);
      await expect(authModal.loginEmailInput).toBeVisible();
      await gotoApp(staffPage, '/dashboard');
      await expect(authModal.loginEmailInput).toBeVisible();
    }

    async function signStaffBackIn(destination: RegExp) {
      await authModal.fillLogin(staffEmail, staffPassword);
      await authModal.submitLogin();
      await waitForAppUrl(staffPage, destination, 30_000);
    }

    await test.step('Sidebar Sign Out ends the staff session', async () => {
      await staffPage.getByRole('button', { name: 'User profile and menu' }).click();
      await signOutAndRequireLogin(staffPage.getByRole('button', { name: 'Sign Out', exact: true }));
      await signStaffBackIn(/\/dashboard$/);
    });

    await test.step('Invitation account switch ends the staff session', async () => {
      await gotoApp(staffPage, '/invite');
      await signOutAndRequireLogin(staffPage.getByRole('button', { name: 'Sign out and use the invited account' }));
      await signStaffBackIn(/\/invite$/);
    });

    // ── 4. Owner: the member is listed, then removed ─────────────────────────
    await teamSettings.goto();
    await teamSettings.expectMemberVisible(staffEmail);
    await teamSettings.removeMember(staffEmail);
    await teamSettings.expectMemberNotVisible(staffEmail);

    // ── 5. Removed person: no business any more -> /dashboard sends them to business setup ─
    await gotoApp(staffPage, '/dashboard');
    await waitForAppUrl(staffPage, /\/settings/, 20_000);
    await expect(staffPage.locator('input[name="legal_name"]')).toBeEnabled({ timeout: 15_000 });

    await staffContext.close();
    await ownerContext.close();
  });
});
