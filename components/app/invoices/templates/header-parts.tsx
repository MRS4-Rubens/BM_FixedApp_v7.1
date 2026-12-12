import type { ReactNode } from 'react';
import {
  A4_HEADER_WIDTH_PX,
  A5_HEADER_WIDTH_PX,
  availableNameWidthPx,
  fitBrandName,
  INVOICE_LOGO_BOX_PX,
  MAX_SINGLE_LINE_PX_WITH_LOGO,
  MAX_SINGLE_LINE_PX_WITHOUT_LOGO,
  type BrandNameLayout,
} from '@/lib/invoices/brand-name-fit';

export type TaglineTone = 'black' | 'blue' | 'slate';

export function InvoiceHeaderLogo({ src }: { src: string }) {
  return (
    <div
      data-hdr="logo"
      className="shrink-0 select-none"
      style={{ width: INVOICE_LOGO_BOX_PX, height: INVOICE_LOGO_BOX_PX }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Business logo" className="block h-full w-full object-contain" />
    </div>
  );
}

export function TaxInvoiceHeading({ className }: { className: string }) {
  return (
    <h2 className={`whitespace-nowrap text-[13px] font-black uppercase leading-tight tracking-[0.12em] underline decoration-1 underline-offset-[3px] ${className}`}>
      <span className="-mr-[0.12em]">TAX INVOICE</span>
    </h2>
  );
}

export function TaglinePill({ text, tone }: { text: string; tone: TaglineTone }) {
  if (!text) {
    return null;
  }
  const sizeClass = text.length > 60 ? 'text-[11px]' : 'text-[12px]';
  const toneClass =
    tone === 'black'
      ? 'border-black text-black'
      : tone === 'blue'
        ? 'border-[#0e3f94] text-[#0e3f94]'
        : 'border-slate-400 text-slate-800';

  return (
    <span
      data-hdr="pill"
      className={`inline-block max-w-full rounded-full border bg-white px-3 py-[2px] font-semibold uppercase tracking-wide leading-tight whitespace-nowrap ${sizeClass} ${toneClass}`}
    >
      {text}
    </span>
  );
}

export function resolveHeaderSubline(inv: {
  invoice_tagline?: string | null;
  nature_of_business?: string | null;
}): { kind: 'tagline'; text: string } | { kind: 'nature'; text: string } | null {
  const trimmedTagline = inv.invoice_tagline?.trim();
  if (trimmedTagline) {
    return { kind: 'tagline', text: trimmedTagline };
  }
  const trimmedNature = inv.nature_of_business?.trim();
  if (trimmedNature) {
    return { kind: 'nature', text: trimmedNature };
  }
  return null;
}

/**
 * Thin vertical divider used between address and phone, and between Invoice No and Date.
 * It is as tall as the capital letters and takes the text colour at half strength.
 */
export function MetaDivider() {
  return <span aria-hidden="true" className="mx-2 inline-block h-[0.8em] w-px bg-current align-[-0.05em] opacity-50" />;
}

export function ContactLine({
  address,
  phones,
  className,
}: {
  address: string;
  phones: string[];
  className?: string;
}) {
  const cleanAddress = address.trim();
  const cleanPhones = phones.map((p) => p.trim()).filter(Boolean);
  const phoneText = cleanPhones.length ? `Ph No.: ${cleanPhones.join(', ')}` : '';

  if (!cleanAddress && !phoneText) {
    return null;
  }

  return (
    <p data-hdr="contact" className={className}>
      {cleanAddress}
      {/* The divider travels WITH the phone number: if the line wraps, "| Ph No.: …" moves down together
          instead of leaving a dangling divider at the end of the address line. */}
      {phoneText && (
        <span className="whitespace-nowrap">
          {cleanAddress && <MetaDivider />}
          {phoneText}
        </span>
      )}
    </p>
  );
}

// These rules travel with the static markup sent to the PDF renderer.
const BRAND_LAYOUT_CSS = `
  [data-invoice-brand] [data-hdr='lockup'] {
    position: relative; display: flex; justify-content: center; align-items: flex-start;
    gap: 12px; box-sizing: border-box;
  }
  [data-invoice-brand] [data-hdr='stack'] {
    box-sizing: border-box; display: flex; flex-direction: column; align-items: center;
    width: max-content; max-width: 100%; min-width: 0; padding-inline: 1px;
  }
  [data-invoice-brand] [data-hdr='name-row'] {
    width: 100%; min-width: 0; text-align: center;
  }
  [data-invoice-brand] [data-hdr='name'] { margin-inline: 0; }
  [data-invoice-brand] [data-hdr='subline'] {
    margin-top: 4px; max-width: 100%; display: flex; justify-content: safe center;
  }
  [data-invoice-brand] [data-hdr='pill'] { width: max-content; max-width: none; flex-shrink: 0; }
  [data-invoice-brand] [data-brand-overflow] [data-hdr='pill'] { max-width: 100%; }
  [data-invoice-brand] [data-hdr='contact'] { max-width: 100%; overflow-wrap: anywhere; }
  [data-invoice-brand] [data-brand-layout] { padding-inline: 0; }
  [data-invoice-brand] [data-brand-layout] [data-hdr='logo'] {
    position: relative; margin-block-end: -${INVOICE_LOGO_BOX_PX}px;
  }
  [data-invoice-brand] [data-brand-layout='wide'] [data-hdr='logo'] { position: absolute; }
  [data-invoice-brand] [data-brand-layout='wide'] [data-hdr='name-row'] {
    transform: translateX(calc(var(--brand-reserve) / 2));
  }
`;

/** Shared header for the three Book Depot templates. */
export function BrandLockup({
  logoSrc,
  name,
  nameClassName,
  subline,
  children,
}: {
  logoSrc: string | null;
  name: string;
  nameClassName: string;
  subline?: ReactNode;
  children?: ReactNode;
}) {
  const logoWidth = logoSrc ? INVOICE_LOGO_BOX_PX : null;
  // One-line names may grow to 32px beside a logo, 28px without one (multi-line sizes are unchanged).
  const sizeCap = { maxSingleLinePx: logoSrc ? MAX_SINGLE_LINE_PX_WITH_LOGO : MAX_SINGLE_LINE_PX_WITHOUT_LOGO };
  const wide = fitBrandName(name, availableNameWidthPx(A4_HEADER_WIDTH_PX, logoWidth), sizeCap);
  const narrow = fitBrandName(name, availableNameWidthPx(A5_HEADER_WIDTH_PX, logoWidth), sizeCap);
  const sameLayout = wide.fontPx === narrow.fontPx && wide.lines.join('\n') === narrow.lines.join('\n');

  const renderName = (layout: BrandNameLayout, visibility: string) => (
    <h1
      data-hdr="name"
      className={`min-w-0 text-center font-black uppercase leading-[1.12] [overflow-wrap:anywhere] ${layout.sizeClass} ${nameClassName} ${visibility}`}
    >
      {layout.lines.map((line, i) => (
        <span key={i} className="block">
          {line}
        </span>
      ))}
    </h1>
  );

  return (
    <div data-invoice-brand="" className="@container w-full">
      <style>{BRAND_LAYOUT_CSS}</style>
      <div data-hdr="lockup" className="w-full px-[1cm]">
        {logoSrc && <InvoiceHeaderLogo src={logoSrc} />}
        <div data-hdr="stack">
          <div data-hdr="name-row">
            {sameLayout ? (
              renderName(wide, '')
            ) : (
              <>
                {renderName(wide, '@max-[747px]:hidden')}
                {renderName(narrow, 'hidden @max-[747px]:block')}
              </>
            )}
          </div>
          {subline && <div data-hdr="subline">{subline}</div>}
          {children}
        </div>
      </div>
    </div>
  );
}
