// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { BusinessProfileInput } from '@/lib/validations/business';
import { BusinessProfileForm } from '@/components/app/settings/business-profile-form';

const { saveBusinessProfile } = vi.hoisted(() => ({ saveBusinessProfile: vi.fn() }));
vi.mock('@/lib/actions/business/save-business-profile', () => ({ saveBusinessProfile }));
vi.mock('@/components/app/settings/profile-spotlight-tour', () => ({
  ProfileSpotlightTour: ({ isOpen, onClose, showCelebration }: {
    isOpen: boolean;
    onClose: () => void;
    showCelebration: boolean;
  }) => (
    <>
      {isOpen && <button type="button" onClick={onClose}>Skip tour</button>}
      {showCelebration && <output>Setup complete</output>}
    </>
  ),
}));

it('opens setup completion on a successful first save after skipping the tour', async () => {
  saveBusinessProfile.mockResolvedValue({ success: true });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<BusinessProfileForm business={null} currentFyLabel="2026–27" />);
    });
    await act(async () => vi.dynamicImportSettled());

    const skip = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Skip tour');
    expect(skip).toBeDefined();
    await act(async () => skip!.click());
    expect(container.textContent).not.toContain('Skip tour');

    const fields: Partial<BusinessProfileInput> = {
      legal_name: 'Test Shop',
      gstin: '27AAAAA0000A1Z5',
      address_line1: 'Test Road',
      city: 'Mumbai',
      pincode: '400001',
      phone: '9000012345',
    };
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    for (const [name, value] of Object.entries(fields)) {
      const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      expect(input, name).not.toBeNull();
      await act(async () => {
        setValue.call(input, value);
        input!.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => vi.dynamicImportSettled());
    expect(saveBusinessProfile).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Setup complete');
    expect(container.textContent).not.toContain('Skip tour');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
