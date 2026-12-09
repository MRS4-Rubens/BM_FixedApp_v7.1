// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpgradePromptModal, type UpgradePromptModalProps } from '@/components/app/subscription/upgrade-prompt-modal';
import { formatPlanPrice, PLAN_CATALOG } from '@/lib/subscriptions/plan-catalog';

const role = vi.hoisted(() => ({ isOwner: true }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/app/current-user-role', () => ({ useIsOwner: () => role.isOwner }));
vi.mock('@/lib/hooks/use-is-client', () => ({ useIsClient: () => true }));

type Plan = NonNullable<UpgradePromptModalProps['recommendedPlan']>;

describe('upgrade prompt plan selection', () => {
  let container: HTMLDivElement;
  let root: Root;
  const close = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    role.isOwner = true;
    close.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function show(isOpen: boolean, recommendedPlan?: Plan) {
    await act(async () => root.render(
      <UpgradePromptModal isOpen={isOpen} onClose={close} title="Upgrade" description="Test upgrade prompt"
        recommendedPlan={recommendedPlan} />,
    ));
  }

  function planButton(plan: Plan) {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
      .find(candidate => candidate.textContent?.trim().startsWith(PLAN_CATALOG[plan].name));
    expect(button, PLAN_CATALOG[plan].name).toBeDefined();
    return button!;
  }

  function expectSelection(plan: Plan) {
    const catalog = PLAN_CATALOG[plan];
    const action = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href^="/checkout?plan="]'))
      .find(candidate => candidate.textContent?.includes('/mo'));
    expect(action?.getAttribute('href')).toBe(`/checkout?plan=${plan}`);
    expect(action?.textContent).toContain(`Upgrade to ${catalog.name} (${formatPlanPrice(plan, 'monthly').headline}/mo)`);
    expect(document.body.textContent).toContain(`What you unlock with ${catalog.name}:`);
    expect(planButton(plan).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1);
    expect(Array.from(document.querySelectorAll('[role="dialog"] li'))).toHaveLength(catalog.features.length);
    for (const feature of catalog.features) expect(document.body.textContent).toContain(feature.label);
  }

  it('defaults to Essentials when the caller does not recommend a plan', async () => {
    await show(true);
    expectSelection('essentials');
  });

  it('opens on Professional when recommended', async () => {
    await show(true, 'professional');
    expectSelection('professional');
  });

  it('keeps a manual choice while the prompt stays open and updates price, features and checkout', async () => {
    await show(true, 'essentials');
    await act(async () => planButton('professional').click());
    await show(true, 'essentials');
    expectSelection('professional');
    await act(async () => planButton('essentials').click());
    expectSelection('essentials');
  });

  it('restores the recommendation when the same mounted modal reopens', async () => {
    await show(true, 'essentials');
    await act(async () => planButton('professional').click());
    expectSelection('professional');
    await show(false, 'essentials');
    await show(true, 'essentials');
    expectSelection('essentials');
  });

  it('follows a new recommendation while open or after being closed', async () => {
    await show(true, 'essentials');
    await show(true, 'professional');
    expectSelection('professional');
    await show(false, 'essentials');
    await show(true, 'essentials');
    expectSelection('essentials');
  });

  it('shows the owner message without a checkout link for non-owners', async () => {
    role.isOwner = false;
    await show(true, 'professional');
    expect(planButton('professional').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('a[href^="/checkout?plan="]')).toBeNull();
    expect(document.body.textContent).toContain('Ask your business owner to upgrade the plan.');
  });
});
