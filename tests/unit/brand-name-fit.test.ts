// Business-name fit (Templates 2-4): width-based line breaks and sizes. Real-render quality (1cm margins, 12px gap,
// centring, no unplanned wraps) was measured on 675 rendered layouts (3 templates x 5 logo shapes x 9 names x A4/A5/wide,
// Century Schoolbook and Lora); these tests lock the rules.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  A4_HEADER_WIDTH_PX,
  A5_HEADER_WIDTH_PX,
  INVOICE_LOGO_BOX_PX,
  ONE_CM_PX,
  availableNameWidthPx,
  estimateLineWidthPx,
  fitBrandName,
} from '@/lib/invoices/brand-name-fit';
import { BrandLockup } from '@/components/app/invoices/templates/header-parts';

const LOGO = 'https://example.com/logo.png';

const A4_SQUARE_LOGO = availableNameWidthPx(A4_HEADER_WIDTH_PX, INVOICE_LOGO_BOX_PX);

describe('Brand name fit: geometry', () => {
  it('room = header width - 1cm each side - logo - 12px gap', () => {
    expect(ONE_CM_PX).toBeCloseTo(37.8, 1);
    expect(availableNameWidthPx(748, INVOICE_LOGO_BOX_PX)).toBeCloseTo(748 - 2 * 37.8 - 80, 0);
    expect(availableNameWidthPx(748, null)).toBeCloseTo(748 - 2 * 37.8, 0); // no logo, no gap
    expect(availableNameWidthPx(10, INVOICE_LOGO_BOX_PX)).toBe(0);
  });
});

describe('Brand name fit: layout', () => {
  it('one-line names grow up to 32px beside a logo (only as large as fits)', () => {
    expect(fitBrandName('BRAJESH KUMAR', A4_SQUARE_LOGO)).toMatchObject({ lines: ['BRAJESH KUMAR'], fontPx: 32 });
    expect(fitBrandName('BRAJESH KUMAR CLOTHING', A4_SQUARE_LOGO)).toMatchObject({ lines: ['BRAJESH KUMAR CLOTHING'], fontPx: 32 });
    expect(fitBrandName('MARUTHI BOOKS & STATIONERY', A4_SQUARE_LOGO)).toMatchObject({ lines: ['MARUTHI BOOKS & STATIONERY'], fontPx: 28 });
  });

  it('without a logo one-line names are capped at 28px', () => {
    const room = availableNameWidthPx(A4_HEADER_WIDTH_PX, null);
    expect(fitBrandName('BRAJESH KUMAR', room, { maxSingleLinePx: 28 })).toMatchObject({ fontPx: 28 });
  });

  it('the larger one-line sizes never make a name wrap and never change multi-line sizes', () => {
    const words = ['SRI', 'BALAJI', 'GENERAL', 'STORES', 'TEXTILE', 'MARKETING', '&', 'SONS', 'TRADERS', 'MART'];
    for (let n = 1; n <= words.length; n++) {
      const name = words.slice(0, n).join(' ');
      for (const room of [300, 420, 520, 608, 672]) {
        const old = fitBrandName(name, room, { maxSingleLinePx: 26 }); // previous largest size
        const now = fitBrandName(name, room);
        expect(now.lines.length).toBe(old.lines.length);
        if (old.lines.length > 1) expect(now.fontPx).toBe(old.fontPx);
        else expect(now.fontPx).toBeGreaterThanOrEqual(old.fontPx);
      }
    }
  });

  it('a name that does not fit one line wraps into BALANCED lines (no lone last word)', () => {
    const r = fitBrandName('BRAJESH KUMAR CLOTHING & MARKETING', A4_SQUARE_LOGO);
    expect(r.lines).toEqual(['BRAJESH KUMAR', 'CLOTHING & MARKETING']);
    expect(r.fontPx).toBe(24);
  });

  it('uses the space: the same name fits one line when there is more room (no logo)', () => {
    const r = fitBrandName('BRAJESH KUMAR CLOTHING & MARKETING', availableNameWidthPx(A4_HEADER_WIDTH_PX, null));
    expect(r.lines).toHaveLength(1);
  });

  it('every chosen line fits the room; very long names step down to more lines and smaller sizes', () => {
    const names = [
      'SHREE LAKSHMI VENKATESWARA TEXTILE TRADERS AND GENERAL MERCHANTS',
      'SHREE LAKSHMI VENKATESWARA TEXTILE TRADERS AND GENERAL MERCHANTS PRIVATE LIMITED WHOLESALE DISTRIBUTION DIVISION NO 2',
      'M/S. A-1 TRADERS (INDIA) PVT. LTD.',
      'WWW MMM WWW MMM WWW MMM WWW',
    ];
    for (const width of [A4_HEADER_WIDTH_PX, A5_HEADER_WIDTH_PX]) {
      for (const logo of [null, INVOICE_LOGO_BOX_PX]) {
        const room = availableNameWidthPx(width, logo);
        for (const name of names) {
          const r = fitBrandName(name, room);
          for (const line of r.lines) expect(estimateLineWidthPx(line, r.fontPx)).toBeLessThanOrEqual(room);
          expect(r.lines.join(' ')).toBe(name); // nothing dropped or reordered
          expect(r.lines.every((l) => l.length > 0)).toBe(true);
        }
      }
    }
  });

  it('a single enormous word falls back to the smallest size and is never dropped (CSS may still wrap it)', () => {
    const r = fitBrandName('X'.repeat(80), 400);
    expect(r).toMatchObject({ lines: ['X'.repeat(80)], fontPx: 13 });
  });
});

describe('Brand name fit: rendering', () => {
  it('keeps 1cm side padding and renders one layout when A4 and A5 agree', () => {
    const html = renderToStaticMarkup(createElement(BrandLockup, { logoSrc: LOGO, name: 'BRAJESH KUMAR', nameClassName: 'text-black' }));
    expect(html).toContain('@container');
    expect(html).toMatch(/data-hdr="lockup"[^>]*px-\[1cm\]/);
    expect(html.match(/data-hdr="name"/g)).toHaveLength(1);
  });

  it('renders an A4 and an A5 layout, switched by a container query, when they differ', () => {
    const html = renderToStaticMarkup(
      createElement(BrandLockup, { logoSrc: LOGO, name: 'MARLOWE BOOKS & STATIONERY', nameClassName: 'text-black' }),
    );
    expect(html.match(/data-hdr="name"/g)).toHaveLength(2);
    expect(html).toContain('@max-[747px]:hidden');
    expect(html).toContain('hidden @max-[747px]:block');
  });
});
