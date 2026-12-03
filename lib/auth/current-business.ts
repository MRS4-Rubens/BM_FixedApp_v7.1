import { cache } from 'react';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { businesses, type CurrentBusiness } from '@/lib/db/schema';
import { isOwnerRole } from '@/lib/auth/rbac';
import { getCurrentAppUser } from '@/lib/auth/session';

export type { CurrentBusiness } from '@/lib/db/schema';

const workspaceColumns = {
  id: businesses.id,
  legal_name: businesses.legal_name,
  trade_name: businesses.trade_name,
  gstin: businesses.gstin,
  pan: businesses.pan,
  registration_type: businesses.registration_type,
  address_line1: businesses.address_line1,
  address_line2: businesses.address_line2,
  city: businesses.city,
  state_code: businesses.state_code,
  pincode: businesses.pincode,
  phone: businesses.phone,
  email: businesses.email,
  logo_storage_key: businesses.logo_storage_key,
  signature_storage_key: businesses.signature_storage_key,
  bank_account_name: businesses.bank_account_name,
  bank_account_number: businesses.bank_account_number,
  bank_ifsc: businesses.bank_ifsc,
  bank_name: businesses.bank_name,
  invoice_terms: businesses.invoice_terms,
  invoice_number_format: businesses.invoice_number_format,
  invoice_display_prefs: businesses.invoice_display_prefs,
  default_invoice_template: businesses.default_invoice_template,
  credit_note_number_prefix: businesses.credit_note_number_prefix,
  payment_due_days: businesses.payment_due_days,
  nature_of_business: businesses.nature_of_business,
  invoice_tagline: businesses.invoice_tagline,
  alternate_phone: businesses.alternate_phone,
  default_gst_rate_type: businesses.default_gst_rate_type,
  subscription_plan: businesses.subscription_plan,
  subscription_status: businesses.subscription_status,
  trial_ends_at: businesses.trial_ends_at,
  subscription_activated_at: businesses.subscription_activated_at,
  subscription_ends_at: businesses.subscription_ends_at,
  gst_filing_frequency: businesses.gst_filing_frequency,
  created_at: businesses.created_at,
  updated_at: businesses.updated_at,
};

/** PERF-004: request-scoped business data shared by workspace pages. Billing reads the payment reference separately. */
export const getCurrentBusiness = cache(async (): Promise<CurrentBusiness | null> => {
  const user = await getCurrentAppUser();
  if (!user.business_id) return null;
  const [row] = await db.select(workspaceColumns).from(businesses).where(eq(businesses.id, user.business_id)).limit(1);
  return row ?? null;
});

/** Use only for owner billing; ordinary workspace pages share the public-to-members projection above. */
export const getCurrentBusinessPaymentReference = cache(async (): Promise<string | null> => {
  const user = await getCurrentAppUser();
  if (!user.business_id || !isOwnerRole(user.role)) return null;

  const [row] = await db
    .select({ active_utr_no: businesses.active_utr_no })
    .from(businesses)
    .where(eq(businesses.id, user.business_id))
    .limit(1);
  return row?.active_utr_no ?? null;
});

