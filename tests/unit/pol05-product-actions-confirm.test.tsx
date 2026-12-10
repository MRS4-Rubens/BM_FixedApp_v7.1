// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductActions } from '@/components/app/products/product-actions';
import { CurrentUserRoleProvider } from '@/components/app/current-user-role';
import { SERVER_UNREACHABLE_MESSAGE } from '@/lib/actions/_shared/client-errors';
import type { AppRole } from '@/lib/auth/rbac';
import type { products } from '@/lib/db/schema';

const mock = vi.hoisted(() => ({ deactivate: vi.fn(), reactivate: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mock.refresh }) }));
vi.mock('@/lib/actions/products/deactivate-product', () => ({ deactivateProduct: mock.deactivate }));
vi.mock('@/lib/actions/products/reactivate-product', () => ({ reactivateProduct: mock.reactivate }));

const id = 'product-fixture';
const success = { success: true, data: {} };

describe('product status confirmation', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.resetAllMocks();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  async function show(isActive: boolean, role: AppRole = 'owner') {
    await act(async () => root.render(
      <CurrentUserRoleProvider role={role}>
        <ProductActions product={{ id, is_active: isActive } as typeof products.$inferSelect} />
      </CurrentUserRoleProvider>,
    ));
  }

  function button(label: string, scope: ParentNode = host) {
    const match = Array.from(scope.querySelectorAll('button')).find(element => element.textContent?.trim() === label);
    expect(match, label).toBeDefined();
    return match!;
  }

  function dialog() {
    return document.querySelector('[role="alertdialog"]:not([data-closed])');
  }

  async function click(element: HTMLButtonElement) {
    await act(async () => element.click());
  }

  it('opens and cancels without sending a product action or refreshing', async () => {
    mock.deactivate.mockResolvedValue(success);
    await show(true);
    await click(button('Deactivate Product'));
    expect(dialog()?.textContent).toContain('existing invoices will be preserved');
    expect(mock.deactivate).not.toHaveBeenCalled();
    await click(button('Cancel', dialog()!));
    expect(dialog()).toBeNull();
    expect(mock.deactivate).not.toHaveBeenCalled();
    expect(mock.reactivate).not.toHaveBeenCalled();
    expect(mock.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['Deactivate', true, mock.deactivate, mock.reactivate],
    ['Reactivate', false, mock.reactivate, mock.deactivate],
  ] as const)('awaits %s, then closes without an extra client refresh', async (label, isActive, action, other) => {
    let finish!: (value: typeof success) => void;
    action.mockReturnValue(new Promise<typeof success>(resolve => { finish = resolve; }));
    await show(isActive, 'staff');
    await click(button(label + ' Product'));
    expect(action).not.toHaveBeenCalled();
    const confirm = button(label, dialog()!);
    await click(confirm);
    expect(dialog()).not.toBeNull();
    expect(confirm.disabled).toBe(true);
    expect(button('Cancel', dialog()!).disabled).toBe(true);
    expect(button('Updating...').disabled).toBe(true);
    expect(mock.refresh).not.toHaveBeenCalled();
    await click(confirm);
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith({ id });
    expect(other).not.toHaveBeenCalled();
    await act(async () => finish(success));
    expect(mock.refresh).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    await show(!isActive, 'staff');
    expect(button((isActive ? 'Reactivate' : 'Deactivate') + ' Product').disabled).toBe(false);
  });

  it.each([
    ['returned failure', () => mock.deactivate.mockResolvedValueOnce({ success: false, error: { message: 'Fixture request denied' } }), 'Fixture request denied'],
    ['transport rejection', () => mock.deactivate.mockRejectedValueOnce(new Error('Fixture network error')), SERVER_UNREACHABLE_MESSAGE],
  ])('shows feedback without refreshing after %s and permits a retry', async (_, setOutcome, message) => {
    setOutcome();
    mock.deactivate.mockResolvedValue(success);
    await show(true);
    await click(button('Deactivate Product'));
    await click(button('Deactivate', dialog()!));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(mock.refresh).not.toHaveBeenCalled();
    expect(button('Deactivate Product').disabled).toBe(false);
    await click(button('Deactivate Product'));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await click(button('Deactivate', dialog()!));
    expect(mock.deactivate).toHaveBeenCalledTimes(2);
    expect(mock.refresh).not.toHaveBeenCalled();
  });

  it('keeps the action hidden for read-only accountants', async () => {
    await show(true, 'accountant');
    expect(host.querySelector('button')).toBeNull();
    expect(dialog()).toBeNull();
    expect(mock.deactivate).not.toHaveBeenCalled();
    expect(mock.reactivate).not.toHaveBeenCalled();
  });
});
