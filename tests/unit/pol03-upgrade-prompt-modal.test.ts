import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/**
 * POL-03: `UpgradePromptModal` declared `recommendedPlan?: 'essentials' | 'professional'` in its props, but never
 * destructured it and hardcoded `selectedPlan` and `PLAN_CATALOG.essentials` everywhere.
 */
describe('POL-03: UpgradePromptModal honors recommendedPlan and updates selectedPlan dynamically', () => {
  const src = read('components/app/subscription/upgrade-prompt-modal.tsx');

  it('destructures recommendedPlan with default essentials and initializes selectedPlan from it', () => {
    expect(src).toContain("recommendedPlan = 'essentials'");
    expect(src).toContain("useState<'essentials' | 'professional'>(recommendedPlan)");
    expect(src).toContain('PLAN_CATALOG[selectedPlan]');
  });

  it('renders dynamic plan name and monthly price on the primary CTA instead of hardcoded essentials', () => {
    expect(src).toContain('href={`/checkout?plan=${selectedPlan}`}');
    expect(src).toContain('Upgrade to {activePlan.name} ({activeMonthlyPrice.headline}/mo)');
    expect(src).not.toContain('What you unlock with Essentials Pro:');
  });
});
