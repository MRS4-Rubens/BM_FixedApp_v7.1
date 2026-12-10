import { getPlanEntitlements } from '@/lib/subscriptions/entitlements';
import { buildLogoUrl } from '@/lib/storage/logo-url';
import type { InvoiceTemplateProps } from './templates/template-1';
import type { InvoiceLineItem } from './templates/types';
import type { InvoiceDisplayPrefs } from '@/lib/db/schema/_display_prefs';

export interface InvoicePrintViewProps {
  invoice: {
    id: string;
    business_name: string;
    city: string | null;
    seller_gstin_snapshot: string | null;
    phone: string | null;
    bank_name: string | null;
    bank_account_number: string | null;
    bank_ifsc: string | null;
    invoice_terms: string | null;
    invoice_number: string;
    invoice_date: string | Date | null;
    billing_name_snapshot: string | null;
    billing_gstin_snapshot: string | null;
    billing_address_snapshot: string | null;
    place_of_supply_state_code: string | null;
    subtotal_paise: number;
    total_cgst_paise: number;
    total_sgst_paise: number;
    total_igst_paise: number;
    total_tax_paise: number;
    grand_total_paise: number;
    invoice_template?: string | null;
    gst_rate_type?: string | null;
    nature_of_business?: string | null;
    invoice_tagline?: string | null;
    alternate_phone?: string | null;
    address_line1?: string | null;
    address_line2?: string | null;
    pincode?: string | null;
    business_id?: string;
    logo_storage_key?: string | null;
    logo_url?: string | null;
    logo_base64?: string | null;
    signature_data_uri?: string | null;
    has_watermark?: boolean;
    subscription_plan?: string | null;
    subscription_status?: string | null;
    trial_ends_at?: Date | string | null;
    customer?: {
      phone?: string | null;
    } | null;
    lineItems: InvoiceLineItem[];
    [key: string]: unknown;
  };
  businessStateCode: string;
  printSize?: 'A4' | 'A5';
  hasWatermark?: boolean;
  displayPrefs: InvoiceDisplayPrefs;
}

export function buildInvoiceTemplateProps({
  invoice,
  businessStateCode,
  printSize = 'A4',
  hasWatermark,
  displayPrefs,
}: InvoicePrintViewProps): { templateId: string; templateProps: InvoiceTemplateProps } {
  const templateId = invoice.invoice_template || 'template_1';

  const logoUrl =
    invoice.logo_url ??
    (invoice.business_id && invoice.logo_storage_key
      ? buildLogoUrl(invoice.business_id, invoice.logo_storage_key)
      : null);

  const effectiveHasWatermark = (() => {
    if (hasWatermark !== undefined) return hasWatermark;
    if (invoice.has_watermark !== undefined) return invoice.has_watermark;
    if (invoice.subscription_plan) {
      return getPlanEntitlements({
        subscription_plan: invoice.subscription_plan,
        subscription_status: invoice.subscription_status,
        trial_ends_at: invoice.trial_ends_at,
      }).hasWatermark;
    }
    return false;
  })();

  const templateProps: InvoiceTemplateProps = {
    invoice: {
      ...invoice,
      city: invoice.city || null,
      phone: invoice.phone || null,
      bank_name: invoice.bank_name || null,
      bank_account_number: invoice.bank_account_number || null,
      bank_ifsc: invoice.bank_ifsc?.toUpperCase() || null,
      invoice_terms: invoice.invoice_terms || null,
      seller_gstin_snapshot: invoice.seller_gstin_snapshot?.toUpperCase() || null,
      billing_name_snapshot: invoice.billing_name_snapshot || null,
      billing_gstin_snapshot: invoice.billing_gstin_snapshot?.toUpperCase() || null,
      place_of_supply_state_code: invoice.place_of_supply_state_code || null,
      nature_of_business: invoice.nature_of_business || null,
      invoice_tagline: invoice.invoice_tagline || null,
      alternate_phone: invoice.alternate_phone || null,
      address_line1: invoice.address_line1 || null,
      address_line2: invoice.address_line2 || null,
      pincode: invoice.pincode || null,
      logo_url: logoUrl,
      logo_base64: invoice.logo_base64 || null,
    },
    businessStateCode,
    printSize,
    hasWatermark: effectiveHasWatermark,
    displayPrefs,
  };

  return { templateId, templateProps };
}
