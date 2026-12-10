import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  selectLimit: vi.fn(),
  insertReturning: vi.fn(),
  updateReturning: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
}));

vi.mock('@/lib/actions/_shared/logger', () => ({
  logError: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mocks.selectLimit,
        }),
      }),
    }),
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => ({
          returning: mocks.insertReturning,
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: mocks.updateReturning,
        }),
      }),
    }),
  },
}));

import LoginPage from '@/app/(auth)/login/page';
import SignupPage from '@/app/(auth)/signup/page';
import { buildAuthRedirectTarget } from '@/lib/auth/auth-redirect';
import { ensureAppUser } from '@/lib/auth/ensure-app-user';
import { logError } from '@/lib/actions/_shared/logger';
import { FOCUS_THROTTLE_MS, shouldRefreshOnNavigate } from '@/components/app/notifications/refresh-policy';

describe('SPA-M5: server auth redirects, ensureAppUser select-first, and bell cooldown', () => {
  beforeEach(() => {
    mocks.redirect.mockClear();
    mocks.selectLimit.mockReset();
    mocks.insertReturning.mockReset();
    mocks.updateReturning.mockReset();
    vi.mocked(logError).mockClear();
  });

  it('converts /login and /signup into Server Components preserving query parameters', async () => {
    const loginSrc = fs.readFileSync(path.resolve(process.cwd(), 'app/(auth)/login/page.tsx'), 'utf8');
    const signupSrc = fs.readFileSync(path.resolve(process.cwd(), 'app/(auth)/signup/page.tsx'), 'utf8');
    expect(loginSrc).not.toContain('use client');
    expect(signupSrc).not.toContain('use client');

    expect(buildAuthRedirectTarget('login', { next: '/invoices', invited: '1' })).toBe(
      '/?next=%2Finvoices&invited=1&auth=login',
    );
    expect(buildAuthRedirectTarget('signup', { auth: 'login', ref: ['a', 'b'] })).toBe(
      '/?auth=signup&ref=a&ref=b',
    );

    await expect(LoginPage({ searchParams: Promise.resolve({ next: '/dashboard' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/?next=%2Fdashboard&auth=login',
    );
    await expect(SignupPage({ searchParams: Promise.resolve({ plan: 'essentials' }) })).rejects.toThrow(
      'NEXT_REDIRECT:/?plan=essentials&auth=signup',
    );
  });

  it('ensureAppUser queries SELECT first for existing users without running INSERT', async () => {
    const existingRow = {
      id: 'u1',
      auth_user_id: 'auth-1',
      email: 'owner@example.com',
      role: 'owner',
      display_name: 'Owner',
      business_id: 'b1',
      created_at: new Date(),
      updated_at: new Date(),
    };
    mocks.selectLimit.mockResolvedValueOnce([existingRow]);

    const res = await ensureAppUser({ authUserId: 'auth-1', email: 'owner@example.com' });
    expect(res).toEqual(existingRow);
    expect(mocks.selectLimit).toHaveBeenCalledTimes(1);
    expect(mocks.insertReturning).not.toHaveBeenCalled();
  });

  it('ensureAppUser inserts on signup and handles concurrent insert race', async () => {
    const createdRow = {
      id: 'u2',
      auth_user_id: 'auth-2',
      email: null,
      role: 'owner',
      display_name: 'New',
      business_id: null,
      created_at: new Date(),
      updated_at: new Date(),
    };
    // Misses initial SELECT, succeeds on INSERT
    mocks.selectLimit.mockResolvedValueOnce([]);
    mocks.insertReturning.mockResolvedValueOnce([createdRow]);

    const res1 = await ensureAppUser({ authUserId: 'auth-2', displayName: 'New' });
    expect(res1).toEqual(createdRow);
    expect(mocks.selectLimit).toHaveBeenCalledTimes(1);
    expect(mocks.insertReturning).toHaveBeenCalledTimes(1);

    // Concurrent race: misses initial SELECT, INSERT conflicts ([]), re-SELECTs and backfills email
    mocks.selectLimit.mockReset();
    mocks.insertReturning.mockReset();
    mocks.selectLimit.mockResolvedValueOnce([]).mockResolvedValueOnce([createdRow]);
    mocks.insertReturning.mockResolvedValueOnce([]);
    mocks.updateReturning.mockResolvedValueOnce([{ ...createdRow, email: 'race@example.com' }]);

    const res2 = await ensureAppUser({ authUserId: 'auth-2', email: 'race@example.com' });
    expect(res2.email).toBe('race@example.com');
    expect(mocks.selectLimit).toHaveBeenCalledTimes(2);
    expect(mocks.insertReturning).toHaveBeenCalledTimes(1);
    expect(mocks.updateReturning).toHaveBeenCalledTimes(1);
  });

  it('shouldRefreshOnNavigate enforces the cooldown window and NotificationBell wires lastFetchAtRef', () => {
    const now = 1_000_000;
    expect(shouldRefreshOnNavigate(now, now - 10_000)).toBe(false);
    expect(shouldRefreshOnNavigate(now, now - FOCUS_THROTTLE_MS + 1)).toBe(false);
    expect(shouldRefreshOnNavigate(now, now - FOCUS_THROTTLE_MS)).toBe(true);

    const bellSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'components/app/notifications/notification-bell.tsx'),
      'utf8',
    );
    expect(bellSrc).toContain('lastFetchAtRef');
    expect(bellSrc).toContain('shouldRefreshOnNavigate(Date.now(), lastFetchAtRef.current)');
  });

  it.each([false, true])('logs and rethrows a failed email backfill (insert race: %s)', async (raced) => {
    const row = { id: 'u3', email: null };
    if (raced) {
      mocks.selectLimit.mockResolvedValueOnce([]).mockResolvedValueOnce([row]);
      mocks.insertReturning.mockResolvedValueOnce([]);
    } else {
      mocks.selectLimit.mockResolvedValueOnce([row]);
    }
    const failure = new Error('Synthetic backfill failure');
    mocks.updateReturning.mockRejectedValueOnce(failure);

    await expect(ensureAppUser({ authUserId: 'auth-3', email: 'backfill@example.test' })).rejects.toBe(failure);
    expect(logError).toHaveBeenCalledExactlyOnceWith('ensure-app-user', failure, { authUserId: 'auth-3' });
  });
});
