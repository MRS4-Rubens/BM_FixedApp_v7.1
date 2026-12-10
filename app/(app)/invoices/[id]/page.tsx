import { getInvoice } from '@/lib/actions/invoices/get-invoice';
import { InvoiceForm, type InvoiceFormInitialData } from '@/components/app/invoices/invoice-form';
import { InvoiceDetail } from '@/components/app/invoices/invoice-detail';
import { DraftReadOnlyNotice } from '@/components/app/invoices/draft-read-only-notice';
import { canEditBusinessData } from '@/lib/auth/rbac';
import { db } from '@/lib/db/client';
import { taxRates, financialYears } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { getCurrentAppUser } from '@/lib/auth/session';
import { getCurrentBusiness } from '@/lib/auth/current-business';
import { listPayments, type PaymentListItem } from '@/lib/actions/payments/list-payments';
import { listCreditNotes, type CreditNoteListItem } from '@/lib/actions/credit-notes/list-credit-notes';
import { resolveSellerDetails, toInvoicePrintFields, type SellerDetails } from '@/lib/invoices/seller-snapshot';
import { resolveFinalizedDisplayPrefs } from '@/lib/invoices/display-prefs';
import { buildLogoUrl } from '@/lib/storage/logo-url';
import { loadSignatureDataUri } from '@/lib/storage/signature';
import type { CustomerOption } from '@/lib/pickers/types';

// bounds after()-scheduled PDF archival started by finalize server actions
export const maxDuration = 60;

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  
  const result = await getInvoice({ id });
  if (!result.success) {
    const { code } = result.error;
    // createAuthenticatedAction reports a missing session/app user as NO_APP_USER.
    if (code === 'NO_APP_USER') redirect('/login');
    if (code === 'NO_BUSINESS') redirect('/settings');
    // Missing, another business's invoice, or a malformed id: the branded 404 (and noindex), never a hint that
    // the id exists.
    if (code === 'NOT_FOUND' || code === 'VALIDATION_ERROR') notFound();
    // Anything else is unexpected: let the route error boundary handle it instead of mislabelling it "not found".
    throw new Error('Failed to load invoice.');
  }
  
  const invoice = result.data;
  const appUser = await getCurrentAppUser();
  if (!appUser?.business_id) redirect('/settings');

  const business = await getCurrentBusiness();
  if (!business) redirect('/settings');

  if (invoice?.lifecycle_status === 'draft') {
    if (!canEditBusinessData(appUser.role)) {
      return (
        <DraftReadOnlyNotice
          invoiceDate={invoice.invoice_date}
          customerName={invoice.customer?.name ?? invoice.billing_name_snapshot}
          grandTotalPaise={invoice.grand_total_paise}
        />
      );
    }

    const initialCustomer: CustomerOption | null = invoice.customer
      ? {
          id: invoice.customer.id,
          name: invoice.customer.name,
          gstin: invoice.customer.gstin,
          state_code: invoice.customer.state_code,
          address_line1: invoice.customer.address_line1,
          address_line2: invoice.customer.address_line2,
          city: invoice.customer.city,
          pincode: invoice.customer.pincode,
          phone: invoice.customer.phone,
        }
      : null;

    const [allTaxRates, activeFys, signatureDataUri] = await Promise.all([
      db.select().from(taxRates).where(eq(taxRates.is_active, true)),
      db.select().from(financialYears).where(eq(financialYears.business_id, appUser.business_id)),
      business.signature_storage_key
        ? loadSignatureDataUri(business.signature_storage_key).catch(() => null)
        : Promise.resolve(null),
    ]);

    // Convert line items to Draft Input Format
    const initialData: InvoiceFormInitialData = {
      id: invoice.id,
      customer_id: invoice.customer_id || '',
      billing_name: invoice.billing_name_snapshot || '',
      billing_gstin: invoice.billing_gstin_snapshot || '',
      place_of_supply_state_code: invoice.place_of_supply_state_code || business.state_code,
      notes: invoice.notes || '',
      invoice_template: invoice.invoice_template || 'template_1',
      line_items: invoice.lineItems.map(li => ({
        product_id: li.product_id || '',
        description: li.description,
        hsn_sac_code: li.hsn_sac_code,
        quantity: Number(li.quantity),
        unit_of_measurement: li.unit_of_measurement, // passed through unchanged (legacy units fail validation on save; see InvoiceFormInitialLine)
        unit_price: li.unit_price_paise / 100,
        discount: (() => {
          const qty = Number(li.quantity) || 0;
          const grossPaise = Math.round(qty * li.unit_price_paise);
          return grossPaise > 0 ? Math.round((li.discount_paise / grossPaise) * 100) : 0;
        })(),
        tax_rate_id: allTaxRates.find(tr => Number(tr.rate_percentage) === Number(li.tax_rate_percentage))?.id || allTaxRates[0]?.id || ''
      }))
    };

    return (
      <InvoiceForm
        accountId={appUser.id}
        initialData={initialData}
        initialCustomer={initialCustomer}
        taxRates={allTaxRates}
        business={business}
        activeFys={activeFys}
        isDraft={true}
        signatureDataUri={signatureDataUri}
      />
    );
  }

  // Finalized
  let seller: SellerDetails;
  try {
    seller = resolveSellerDetails(invoice, null);
  } catch {
    return (
      <div className="p-4 text-destructive">
        The seller snapshot for this finalized invoice is missing or corrupt.
      </div>
    );
  }

  let payments: PaymentListItem[] = [];
  let creditNotesList: readonly CreditNoteListItem[] = [];
  // BUG-04: a failed load is NOT "no payments" — the detail view hides the balance and the payment form and says so.
  let historyLoadFailed = false;
  const displayPrefs = resolveFinalizedDisplayPrefs(invoice?.display_prefs_snapshot);
  const [pResult, cnResult, signatureDataUri] = await Promise.all([
    invoice?.lifecycle_status === 'finalized' ? listPayments({ invoice_id: id }) : Promise.resolve(null),
    invoice?.lifecycle_status === 'finalized' ? listCreditNotes({ invoice_id: id }) : Promise.resolve(null),
    seller.signatureStorageKey ? loadSignatureDataUri(seller.signatureStorageKey) : Promise.resolve(null),
  ]);
  if (pResult?.success) payments = pResult.data;
  if (cnResult?.success) creditNotesList = cnResult.data.items;
  historyLoadFailed = Boolean(
    invoice?.lifecycle_status === 'finalized' && (!pResult?.success || !cnResult?.success)
  );

  return (
    <InvoiceDetail 
      displayPrefs={displayPrefs}
      invoice={{
        ...invoice, 
        ...toInvoicePrintFields(seller),
        logo_url: seller.logoStorageKey ? buildLogoUrl(invoice.business_id, seller.logoStorageKey) : null,
        signature_data_uri: signatureDataUri,
        customer_email: invoice.customer?.email,
        customer_phone: invoice.customer?.phone,
        upi_id: ((business as Record<string, unknown>).upi_id as string) || null,
        subscription_plan: business.subscription_plan,
        subscription_status: business.subscription_status,
        trial_ends_at: business.trial_ends_at,
      }} 
      payments={payments}
      creditNotes={creditNotesList}
      historyLoadFailed={historyLoadFailed}
      businessStateCode={seller.stateCode}
      business={{
        legal_name: business.legal_name,
        trade_name: business.trade_name,
        subscription_plan: business.subscription_plan,
        subscription_status: business.subscription_status,
        trial_ends_at: business.trial_ends_at,
        subscription_activated_at: business.subscription_activated_at,
        subscription_ends_at: business.subscription_ends_at,
      }}
    />
  );
}
