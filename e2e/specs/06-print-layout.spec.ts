import { test, expect } from '../fixtures/test';
import * as path from 'path';
import * as fs from 'fs';
import { loadJourneyState } from '../fixtures/test';

const USER_STATE_PATH = path.resolve(process.cwd(), 'e2e/.auth/user.json');

test.describe('06 - Print Layout & PDF Generation', () => {
  test.beforeEach(async () => {
    if (!fs.existsSync(USER_STATE_PATH)) {
      test.skip(true, 'e2e/.auth/user.json not found; requires journey spec to run first');
    }
  });

  test.use({ storageState: USER_STATE_PATH });

  test('finalized invoice print layout hides chrome and fits A4 page', async ({ page }) => {
    const journey = loadJourneyState();
    if (!journey?.invoiceId) {
      test.skip(true, 'No journey state invoiceId recorded; requires 01-journey to run first');
      return;
    }

    await page.goto(`/invoices/${journey.invoiceId}`);
    await expect(page).toHaveURL(new RegExp(`.*invoices/${journey.invoiceId}.*`));

    // Wait for the invoice detail container to load
    await expect(page.locator('#inv-controls')).toBeVisible();

    // A printer lays the page out at paper width, but emulateMedia keeps the 1440px desktop viewport. Use an A4
    // viewport (794x1123 CSS px at 96 dpi) so the layout is measured the way it is printed.
    await page.setViewportSize({ width: 794, height: 1123 });
    await page.emulateMedia({ media: 'print' });

    // 1. Sidebar, topbar and invoice controls should be hidden in print mode
    // Use real visibility (ancestors included): the controls live inside a print:hidden container, so their own
    // computed display stays 'flex' while nothing is rendered.
    const sidebar = page.locator('aside, [data-testid="app-sidebar"]').first();
    if (await sidebar.count() > 0) await expect(sidebar).toBeHidden();

    const topbar = page.locator('header').first();
    if (await topbar.count() > 0) await expect(topbar).toBeHidden();

    await expect(page.locator('#inv-controls')).toBeHidden();

    // 2. Printable invoice view should be visible and not exceed A4 width (794px + 2px tolerance)
    const printView = page.locator('.print\\:block');
    await expect(printView).toBeVisible();

    const boundingBox = await printView.boundingBox();
    expect(boundingBox).not.toBeNull();
    if (boundingBox) {
      expect(boundingBox.width).toBeLessThanOrEqual(796); // 794px + 2px tolerance
    }
    // Nothing may spill sideways off the A4 page.
    const fitsA4 = await page.evaluate(() => document.documentElement.scrollWidth <= 796);
    expect(fitsA4).toBe(true);

    // 3. Generate PDF via Playwright (Chromium only)
    const pdfBuffer = await page.pdf({ format: 'A4' });
    expect(pdfBuffer).toBeDefined();
    expect(pdfBuffer.length).toBeGreaterThan(100);

    // Verify PDF header magic bytes "%PDF-"
    const pdfHeader = pdfBuffer.subarray(0, 5).toString('ascii');
    expect(pdfHeader).toBe('%PDF-');

    // Verify PDF contains EOF trailer marker
    const pdfString = pdfBuffer.toString('latin1');
    expect(pdfString).toContain('%%EOF');
  });

  test('Template 1 keeps printed totals inside the card from a wide window', async ({ page }) => {
    const invoiceId = loadJourneyState()?.invoiceId;
    expect(invoiceId, 'The journey must finalize an invoice for the print test').toBeTruthy();

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/invoices/${invoiceId}`);
    await expect(page.locator('#inv-controls')).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    const card = page.locator('.print\\:block .template-1-root [data-preview-totals]');
    await expect(card).toBeVisible();
    await expect(card.getByText('Grand Total', { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => window.innerWidth)).toBe(1440);

    // A span can extend past the card's overflow clip even though Playwright sees it as visible.
    const amounts = card.locator(':scope > div > span:last-child');
    expect(await amounts.count()).toBeGreaterThanOrEqual(3);
    await expect.poll(() => amounts.evaluateAll((elements) => elements.map((element) => {
      const card = element.closest('[data-preview-totals]')!;
      const bounds = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      const left = bounds.left + parseFloat(style.borderLeftWidth);
      const right = bounds.right - parseFloat(style.borderRightWidth);
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      return {
        amount: element.textContent?.trim(),
        fits: text.width > 0 && text.left >= left - 0.5 && text.right <= right + 0.5,
      };
    }))).toEqual(Array.from({ length: await amounts.count() }, () => ({
      amount: expect.stringContaining('₹'),
      fits: true,
    })));
  });
});

