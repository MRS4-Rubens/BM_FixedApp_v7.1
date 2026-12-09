import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import CheckoutPage from '@/app/(app)/checkout/page';

const { select, buildQr } = vi.hoisted(() => ({
  select: vi.fn(() => { throw new Error('Pending claim lookup unavailable'); }),
  buildQr: vi.fn(),
}));

vi.mock('@/app/(app)/checkout/checkout-form', () => ({ CheckoutForm: () => null }));
vi.mock('@/lib/auth/session', () => ({
  getCurrentAppUser: async () => ({ role: 'owner', business_id: 'fixture-business' }),
}));
vi.mock('@/lib/auth/current-business', () => ({
  getCurrentBusiness: async () => ({ id: 'fixture-business' }),
}));
vi.mock('@/lib/config/payee', () => ({
  getAuthoritativePayeeConfig: async () => ({ status: 'unavailable', problems: [] }),
  describePayeeProblems: () => 'Fixture payee unavailable',
}));
vi.mock('@/lib/db/client', () => ({ db: { select } }));
vi.mock('@/lib/payments/upi-qr', () => ({ buildUpiQrDataUrl: buildQr }));
vi.mock('@/lib/actions/_shared/logger', () => ({ logWarn: vi.fn() }));

it('renders the payments-unavailable notice without reading claims or generating QR codes', async () => {
  const element = await CheckoutPage({});

  expect(renderToStaticMarkup(element)).toContain('Payments are temporarily unavailable');
  expect(select).not.toHaveBeenCalled();
  expect(buildQr).not.toHaveBeenCalled();
});
