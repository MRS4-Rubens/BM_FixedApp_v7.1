import * as Sentry from '@sentry/nextjs';
import { expect, it, vi } from 'vitest';
import { renderHtmlToPdfBuffer, PdfRenderError } from '@/lib/pdf/html-to-pdf-provider';
import { logError } from '@/lib/actions/_shared/logger';
import { sentryRedactionHooks } from '@/lib/observability/sentry-redaction';

vi.mock('@/lib/env', () => ({
  getPdfEnv: () => ({ CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', CLOUDFLARE_API_TOKEN: 'dummy-render-token' }),
}));

it('keeps invoice details in a failed renderer response out of logs and Sentry', async () => {
  const envelopes: unknown[] = [];
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  Sentry.init({
    dsn: 'https://dummy@telemetry.example.invalid/1',
    defaultIntegrations: false,
    skipOpenTelemetrySetup: true,
    sendDefaultPii: false,
    ...sentryRedactionHooks,
    transport: () => ({
      send: async (envelope: unknown) => {
        envelopes.push(envelope);
        return { statusCode: 200 };
      },
      flush: async () => true,
    }),
  });
  const markers = ['Dummy Birch Workshop', 'DUMMY-PDF-17', 'Demo line item'];
  const html = '<p>' + markers.join(' | ') + '</p>';
  try {
    const fetchImpl: typeof fetch = vi.fn().mockResolvedValue(new Response(html, { status: 502 }));
    const error = await renderHtmlToPdfBuffer(html, { fetchImpl, unpaced: true }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(PdfRenderError);
    expect(error).toMatchObject({ message: 'PDF rendering failed (HTTP 502).', kind: 'http', status: 502 });

    logError('archival-failed', error, { kind: 'invoice', documentId: 'dummy-document', attempts: 1 });
    expect(await Sentry.flush(2000)).toBe(true);
    expect(consoleError).toHaveBeenCalledOnce();
    expect(envelopes.length).toBeGreaterThan(0);

    const consoleLine = String(consoleError.mock.calls[0]?.[0]);
    const sentryEvent = JSON.stringify(envelopes);
    for (const output of [consoleLine, sentryEvent]) {
      expect(output).toContain('PDF rendering failed (HTTP 502).');
      for (const marker of markers) {
        expect(output).not.toContain(marker);
      }
    }
  } finally {
    await Sentry.close(2000);
    consoleError.mockRestore();
  }
});
