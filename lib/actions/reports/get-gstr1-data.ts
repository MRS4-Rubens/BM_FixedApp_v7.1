import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { ActionError } from '@/lib/actions/_shared/errors';
import { db, type DbTransaction } from '@/lib/db/client';
import {
  businesses,
  invoices,
  invoiceLineItems,
  creditNotes,
  creditNoteLineItems,
} from '@/lib/db/schema';
import { eq, and, between, asc, ne, sql } from 'drizzle-orm';
import { exportRangeSchema } from '@/lib/validations/export';
import { INDIAN_GST_STATES } from '@/lib/gst/indian-states';
import { isB2clLargeInvoice } from '@/lib/gst/thresholds';
import { HsnSummaryAccumulator } from '@/lib/reports/hsn-summary';
import { groupDocumentSeries, type DocumentSeriesRange } from '@/lib/reports/document-series';

export interface Gstr1B2bRow {
  recipientGstin: string;
  receiverName: string;
  invoiceNumber: string;
  invoiceDate: string; // DD-MMM-YYYY
  invoiceValuePaise: number;
  placeOfSupply: string; // e.g. "27-Maharashtra"
  reverseCharge: string; // 'N'
  applicableTaxRatePercent: string; // ''
  invoiceType: string; // 'Regular'
  eCommerceGstin: string; // ''
  ratePercentage: number;
  taxableValuePaise: number;
  cessAmountPaise: number;
}

export interface Gstr1B2clRow {
  invoiceNumber: string;
  invoiceDate: string;
  invoiceValuePaise: number;
  placeOfSupply: string;
  applicableTaxRatePercent: string;
  ratePercentage: number;
  taxableValuePaise: number;
  cessAmountPaise: number;
  eCommerceGstin: string;
}

export interface Gstr1B2csRow {
  type: string; // 'OE'
  placeOfSupply: string;
  applicableTaxRatePercent: string;
  ratePercentage: number;
  taxableValuePaise: number;
  cessAmountPaise: number;
  eCommerceGstin: string;
}

export interface Gstr1CdnrRow {
  recipientGstin: string;
  receiverName: string;
  noteNumber: string;
  noteDate: string;
  noteType: string; // 'C' for Credit Note
  placeOfSupply: string;
  reverseCharge: string; // 'N'
  noteSupplyType: string; // 'Regular'
  noteValuePaise: number;
  applicableTaxRatePercent: string;
  ratePercentage: number;
  taxableValuePaise: number;
  cessAmountPaise: number;
}

export interface Gstr1CdnurRow {
  urType: string; // 'B2CL' (credit/debit note against a large inter-State B2C invoice)
  noteNumber: string;
  noteDate: string; // DD-MMM-YYYY
  documentType: string; // 'C' for Credit Note
  originalInvoiceNumber: string;
  originalInvoiceDate: string; // DD-MMM-YYYY
  placeOfSupply: string;
  noteValuePaise: number;
  applicableTaxRatePercent: string;
  ratePercentage: number;
  taxableValuePaise: number;
  cessAmountPaise: number;
}

export interface Gstr1HsnRow {
  hsnSacCode: string;
  description: string;
  uqc: string;
  totalQuantity: number;
  totalValuePaise: number;
  ratePercentage: number;
  taxableValuePaise: number;
  integratedTaxPaise: number;
  centralTaxPaise: number;
  stateUtTaxPaise: number;
  cessAmountPaise: number;
}

export interface Gstr1DocRow {
  natureOfDocument: string;
  srNoFrom: string;
  srNoTo: string;
  totalNumber: number;
  cancelled: number;
  netIssued: number;
}

export interface Gstr1ExportData {
  business: {
    legal_name: string;
    trade_name: string | null;
    gstin: string;
    state_code: string;
  };
  label: string;
  startDate: string;
  endDate: string;
  b2b: Gstr1B2bRow[];
  b2cl: Gstr1B2clRow[];
  b2cs: Gstr1B2csRow[];
  cdnr: Gstr1CdnrRow[];
  cdnur: Gstr1CdnurRow[];
  /**
   * GSTR-1 Table 12 is filed in two tabs since the May 2025 return period (GSTN Phase-3 advisory): "B2B Supplies"
   * (recipient has a 15-character GSTIN, the same rule as Tables 4 / 9B-registered) and "B2C Supplies" (everyone else).
   * MONEY-05. A credit note goes to the tab of its own recipient, as a negative row (MONEY-03).
   */
  hsnB2b: Gstr1HsnRow[];
  hsnB2c: Gstr1HsnRow[];
  docs: Gstr1DocRow[];
  summary: {
    b2bCount: number;
    b2bTaxablePaise: number;
    b2bTaxPaise: number;
    b2clCount: number;
    b2clTaxablePaise: number;
    b2clTaxPaise: number;
    b2csCount: number;
    b2csTaxablePaise: number;
    b2csTaxPaise: number;
    cdnrCount: number;
    cdnrTaxablePaise: number;
    cdnrTaxPaise: number;
    cdnurCount: number;
    cdnurTaxablePaise: number;
    cdnurTaxPaise: number;
    totalTaxablePaise: number;
    totalCgstPaise: number;
    totalSgstPaise: number;
    totalIgstPaise: number;
    totalTaxPaise: number;
    totalInvoiceValuePaise: number;
  };
}

// Convert YYYY-MM-DD to standard official GST format: DD-MMM-YYYY (e.g. 01-Aug-2026)
function formatToGstDateFormat(isoDateStr: string | null): string {
  if (!isoDateStr) return '';
  const parts = isoDateStr.split('-');
  if (parts.length !== 3) return isoDateStr;
  const year = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parts[2].padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${day}-${monthNames[monthIdx] || parts[1]}-${year}`;
}

// Convert State Code to official GST Place Of Supply format: "27-Maharashtra"
function formatPlaceOfSupply(stateCode: string | null): string {
  if (!stateCode) return '';
  const state = INDIAN_GST_STATES.find((s) => s.code === stateCode);
  return state ? `${state.code}-${state.name}` : stateCode;
}

interface Gstr1BusinessMeta {
  readonly id: string;
  readonly legal_name: string;
  readonly trade_name: string | null;
  readonly gstin: string | null;
  readonly state_code: string;
  readonly invoice_number_format: string | null;
}

type Gstr1ExportRangeInput = {
  readonly startDate: string;
  readonly endDate: string;
  readonly label: string;
};

async function readGstr1Rows(
  tx: DbTransaction,
  businessId: string,
  input: Gstr1ExportRangeInput,
) {
  const isRegisteredInvoiceSql = sql<boolean>`length(trim(coalesce(${invoices.billing_gstin_snapshot}, ''))) = 15`;

  return [
    await tx
      .select({
        id: invoices.id,
        invoice_number: invoices.invoice_number,
        invoice_date: invoices.invoice_date,
        customer_name: invoices.billing_name_snapshot,
        customer_gstin: invoices.billing_gstin_snapshot,
        place_of_supply_state_code: invoices.place_of_supply_state_code,
        subtotal_paise: invoices.subtotal_paise,
        total_cgst_paise: invoices.total_cgst_paise,
        total_sgst_paise: invoices.total_sgst_paise,
        total_igst_paise: invoices.total_igst_paise,
        total_tax_paise: invoices.total_tax_paise,
        grand_total_paise: invoices.grand_total_paise,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.business_id, businessId),
          eq(invoices.lifecycle_status, 'finalized'),
          between(invoices.invoice_date, input.startDate, input.endDate),
        ),
      )
      .orderBy(asc(invoices.invoice_date), asc(invoices.invoice_number)),

    await tx
      .select({
        invoice_id: invoiceLineItems.invoice_id,
        tax_rate_percentage: invoiceLineItems.tax_rate_percentage,
        taxable_value_paise: sql<number>`coalesce(sum(${invoiceLineItems.taxable_value_paise}), 0)::bigint`,
        cgst_paise: sql<number>`coalesce(sum(${invoiceLineItems.cgst_paise}), 0)::bigint`,
        sgst_paise: sql<number>`coalesce(sum(${invoiceLineItems.sgst_paise}), 0)::bigint`,
        igst_paise: sql<number>`coalesce(sum(${invoiceLineItems.igst_paise}), 0)::bigint`,
      })
      .from(invoiceLineItems)
      .innerJoin(invoices, eq(invoiceLineItems.invoice_id, invoices.id))
      .where(
        and(
          eq(invoices.business_id, businessId),
          eq(invoices.lifecycle_status, 'finalized'),
          between(invoices.invoice_date, input.startDate, input.endDate),
        ),
      )
      .groupBy(invoiceLineItems.invoice_id, invoiceLineItems.tax_rate_percentage),

    await tx
      .select({
        is_b2b: isRegisteredInvoiceSql,
        hsn_sac_code: invoiceLineItems.hsn_sac_code,
        description: sql<string>`min(${invoiceLineItems.description})`,
        unit_of_measurement: invoiceLineItems.unit_of_measurement,
        tax_rate_percentage: invoiceLineItems.tax_rate_percentage,
        quantity: sql<string>`coalesce(sum(${invoiceLineItems.quantity}), 0)::text`,
        taxable_value_paise: sql<number>`coalesce(sum(${invoiceLineItems.taxable_value_paise}), 0)::bigint`,
        cgst_paise: sql<number>`coalesce(sum(${invoiceLineItems.cgst_paise}), 0)::bigint`,
        sgst_paise: sql<number>`coalesce(sum(${invoiceLineItems.sgst_paise}), 0)::bigint`,
        igst_paise: sql<number>`coalesce(sum(${invoiceLineItems.igst_paise}), 0)::bigint`,
      })
      .from(invoiceLineItems)
      .innerJoin(invoices, eq(invoiceLineItems.invoice_id, invoices.id))
      .where(
        and(
          eq(invoices.business_id, businessId),
          eq(invoices.lifecycle_status, 'finalized'),
          between(invoices.invoice_date, input.startDate, input.endDate),
        ),
      )
      .groupBy(
        isRegisteredInvoiceSql,
        invoiceLineItems.hsn_sac_code,
        invoiceLineItems.unit_of_measurement,
        invoiceLineItems.tax_rate_percentage,
      ),

    await tx
      .select({
        id: creditNotes.id,
        credit_note_number: creditNotes.credit_note_number,
        issue_date: creditNotes.issue_date,
        subtotal_paise: creditNotes.subtotal_paise,
        total_cgst_paise: creditNotes.total_cgst_paise,
        total_sgst_paise: creditNotes.total_sgst_paise,
        total_igst_paise: creditNotes.total_igst_paise,
        total_tax_paise: creditNotes.total_tax_paise,
        grand_total_paise: creditNotes.grand_total_paise,
        original_invoice_id: creditNotes.original_invoice_id,
        recipient_gstin: invoices.billing_gstin_snapshot,
        receiver_name: invoices.billing_name_snapshot,
        place_of_supply_state_code: invoices.place_of_supply_state_code,
        original_invoice_number: invoices.invoice_number,
        original_invoice_date: invoices.invoice_date,
        original_invoice_grand_total_paise: invoices.grand_total_paise,
        status: creditNotes.status,
      })
      .from(creditNotes)
      .innerJoin(invoices, eq(creditNotes.original_invoice_id, invoices.id))
      .where(
        and(
          eq(creditNotes.business_id, businessId),
          eq(creditNotes.lifecycle_status, 'finalized'),
          between(creditNotes.issue_date, input.startDate, input.endDate),
        ),
      )
      .orderBy(asc(creditNotes.issue_date), asc(creditNotes.credit_note_number)),

    await tx
      .select({
        credit_note_id: creditNoteLineItems.credit_note_id,
        tax_rate_percentage: creditNoteLineItems.tax_rate_percentage,
        taxable_value_paise: sql<number>`coalesce(sum(${creditNoteLineItems.taxable_value_paise}), 0)::bigint`,
        cgst_paise: sql<number>`coalesce(sum(${creditNoteLineItems.cgst_paise}), 0)::bigint`,
        sgst_paise: sql<number>`coalesce(sum(${creditNoteLineItems.sgst_paise}), 0)::bigint`,
        igst_paise: sql<number>`coalesce(sum(${creditNoteLineItems.igst_paise}), 0)::bigint`,
      })
      .from(creditNoteLineItems)
      .innerJoin(creditNotes, eq(creditNoteLineItems.credit_note_id, creditNotes.id))
      .where(
        and(
          eq(creditNotes.business_id, businessId),
          eq(creditNotes.lifecycle_status, 'finalized'),
          ne(creditNotes.status, 'voided'),
          between(creditNotes.issue_date, input.startDate, input.endDate),
        ),
      )
      .groupBy(creditNoteLineItems.credit_note_id, creditNoteLineItems.tax_rate_percentage),

    await tx
      .select({
        is_b2b: isRegisteredInvoiceSql,
        hsn_sac_code: creditNoteLineItems.hsn_sac_code,
        description: sql<string>`min(${creditNoteLineItems.description})`,
        unit_of_measurement: creditNoteLineItems.unit_of_measurement,
        tax_rate_percentage: creditNoteLineItems.tax_rate_percentage,
        quantity: sql<string>`coalesce(sum(${creditNoteLineItems.quantity}), 0)::text`,
        taxable_value_paise: sql<number>`coalesce(sum(${creditNoteLineItems.taxable_value_paise}), 0)::bigint`,
        cgst_paise: sql<number>`coalesce(sum(${creditNoteLineItems.cgst_paise}), 0)::bigint`,
        sgst_paise: sql<number>`coalesce(sum(${creditNoteLineItems.sgst_paise}), 0)::bigint`,
        igst_paise: sql<number>`coalesce(sum(${creditNoteLineItems.igst_paise}), 0)::bigint`,
      })
      .from(creditNoteLineItems)
      .innerJoin(creditNotes, eq(creditNoteLineItems.credit_note_id, creditNotes.id))
      .innerJoin(invoices, eq(creditNotes.original_invoice_id, invoices.id))
      .where(
        and(
          eq(creditNotes.business_id, businessId),
          eq(creditNotes.lifecycle_status, 'finalized'),
          ne(creditNotes.status, 'voided'),
          between(creditNotes.issue_date, input.startDate, input.endDate),
        ),
      )
      .groupBy(
        isRegisteredInvoiceSql,
        creditNoteLineItems.hsn_sac_code,
        creditNoteLineItems.unit_of_measurement,
        creditNoteLineItems.tax_rate_percentage,
      ),
  ] as const;
}

export async function buildGstr1ExportData(
  business: Gstr1BusinessMeta,
  input: Gstr1ExportRangeInput,
): Promise<Gstr1ExportData> {
  // Every document and aggregate must come from the same snapshot while invoices are finalized or notes voided.
  const [
    rawInvoices,
    groupedInvoiceRateRows,
    groupedInvoiceHsnRows,
    rawCreditNotes,
    groupedCnRateRows,
    groupedCnHsnRows,
  ] = await db.transaction(
    (tx) => readGstr1Rows(tx, business.id, input),
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );

  // Group SQL-aggregated rate rows by invoice_id and ratePercentage
  interface RateGroup {
    ratePercentage: number;
    taxableValuePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
  }
  const invoiceRateGroupsMap = new Map<string, Map<number, RateGroup>>();

  for (const item of groupedInvoiceRateRows) {
    const rateNum = Number(item.tax_rate_percentage);
    let rateMap = invoiceRateGroupsMap.get(item.invoice_id);
    if (!rateMap) {
      rateMap = new Map();
      invoiceRateGroupsMap.set(item.invoice_id, rateMap);
    }
    const existing = rateMap.get(rateNum);
    if (existing) {
      existing.taxableValuePaise += Number(item.taxable_value_paise);
      existing.cgstPaise += Number(item.cgst_paise);
      existing.sgstPaise += Number(item.sgst_paise);
      existing.igstPaise += Number(item.igst_paise);
    } else {
      rateMap.set(rateNum, {
        ratePercentage: rateNum,
        taxableValuePaise: Number(item.taxable_value_paise),
        cgstPaise: Number(item.cgst_paise),
        sgstPaise: Number(item.sgst_paise),
        igstPaise: Number(item.igst_paise),
      });
    }
  }

  // 4. Classify invoices into B2B, B2CL, B2CS
  const b2bRows: Gstr1B2bRow[] = [];
  const b2clRows: Gstr1B2clRow[] = [];
  const b2csAggregateMap = new Map<string, Gstr1B2csRow>();

  let b2bTaxablePaise = 0;
  let b2bTaxPaise = 0;
  let b2clTaxablePaise = 0;
  let b2clTaxPaise = 0;
  let b2csTaxablePaise = 0;
  let b2csTaxPaise = 0;

  const b2bInvoiceNumbers = new Set<string>();
  const b2clInvoiceNumbers = new Set<string>();

  for (const inv of rawInvoices) {
    const isRegistered = Boolean(inv.customer_gstin && inv.customer_gstin.trim().length === 15);
    const isInterState = inv.place_of_supply_state_code !== business.state_code;
    // B2CL threshold is effective-dated (COMP-002): > ₹2,50,000 up to 31-Jul-2024, > ₹1,00,000 from 01-Aug-2024.
    const isLargeInvoice = isB2clLargeInvoice(inv.grand_total_paise, inv.invoice_date);

    const posFormatted = formatPlaceOfSupply(inv.place_of_supply_state_code);
    const dateFormatted = formatToGstDateFormat(inv.invoice_date);

    // Obtain rate groups or fallback
    const rateGroups = invoiceRateGroupsMap.has(inv.id)
      ? Array.from(invoiceRateGroupsMap.get(inv.id)!.values())
      : [{
        ratePercentage: 0,
        taxableValuePaise: inv.subtotal_paise,
        cgstPaise: inv.total_cgst_paise,
        sgstPaise: inv.total_sgst_paise,
        igstPaise: inv.total_igst_paise
      }];

    if (isRegistered) {
      // ----------------------------------------------------
      // Table 4: B2B Invoices (One row per rate percentage)
      // ----------------------------------------------------
      b2bInvoiceNumbers.add(inv.invoice_number);
      for (const rg of rateGroups) {
        b2bRows.push({
          recipientGstin: inv.customer_gstin!.trim().toUpperCase(),
          receiverName: inv.customer_name || 'Registered Recipient',
          invoiceNumber: inv.invoice_number,
          invoiceDate: dateFormatted,
          invoiceValuePaise: inv.grand_total_paise,
          placeOfSupply: posFormatted,
          reverseCharge: 'N',
          applicableTaxRatePercent: '',
          invoiceType: 'Regular',
          eCommerceGstin: '',
          ratePercentage: rg.ratePercentage,
          taxableValuePaise: rg.taxableValuePaise,
          cessAmountPaise: 0,
        });
        b2bTaxablePaise += rg.taxableValuePaise;
        b2bTaxPaise += (rg.cgstPaise + rg.sgstPaise + rg.igstPaise);
      }
    } else if (isInterState && isLargeInvoice) {
      // ----------------------------------------------------
      // Table 5: B2CL (B2C Large) Invoices (inter-State, unregistered, above the effective-dated threshold)
      // ----------------------------------------------------
      b2clInvoiceNumbers.add(inv.invoice_number);
      for (const rg of rateGroups) {
        b2clRows.push({
          invoiceNumber: inv.invoice_number,
          invoiceDate: dateFormatted,
          invoiceValuePaise: inv.grand_total_paise,
          placeOfSupply: posFormatted,
          applicableTaxRatePercent: '',
          ratePercentage: rg.ratePercentage,
          taxableValuePaise: rg.taxableValuePaise,
          cessAmountPaise: 0,
          eCommerceGstin: ''
        });
        b2clTaxablePaise += rg.taxableValuePaise;
        b2clTaxPaise += (rg.cgstPaise + rg.sgstPaise + rg.igstPaise);
      }
    } else {
      // ----------------------------------------------------
      // Table 7: B2CS (B2C Small) Aggregated by POS & Rate
      // ----------------------------------------------------
      for (const rg of rateGroups) {
        const key = `${posFormatted}_${rg.ratePercentage}`;
        if (!b2csAggregateMap.has(key)) {
          b2csAggregateMap.set(key, {
            type: 'OE', // Other than e-commerce
            placeOfSupply: posFormatted,
            applicableTaxRatePercent: '',
            ratePercentage: rg.ratePercentage,
            taxableValuePaise: 0,
            cessAmountPaise: 0,
            eCommerceGstin: ''
          });
        }
        const b2csItem = b2csAggregateMap.get(key)!;
        b2csItem.taxableValuePaise += rg.taxableValuePaise;
        b2csTaxablePaise += rg.taxableValuePaise;
        b2csTaxPaise += (rg.cgstPaise + rg.sgstPaise + rg.igstPaise);
      }
    }
  }

  // 5. HSN Summary (Table 12) from SQL-aggregated Invoice Line Items (MONEY-03 & MONEY-05)
  const hsnB2bSummary = new HsnSummaryAccumulator();
  const hsnB2cSummary = new HsnSummaryAccumulator();
  for (const row of groupedInvoiceHsnRows) {
    (row.is_b2b ? hsnB2bSummary : hsnB2cSummary).addInvoiceLine({
      hsn_sac_code: row.hsn_sac_code,
      description: row.description,
      unit_of_measurement: row.unit_of_measurement,
      quantity: row.quantity,
      tax_rate_percentage: row.tax_rate_percentage,
      taxable_value_paise: Number(row.taxable_value_paise),
      cgst_paise: Number(row.cgst_paise),
      sgst_paise: Number(row.sgst_paise),
      igst_paise: Number(row.igst_paise),
    });
  }

  // 6. Build CDNR (Table 9B), Net B2CS (Table 7), & HSN (Table 12) from SQL-aggregated Credit Note buckets
  const cnItemsByNoteId = new Map<string, Array<{
    tax_rate_percentage: string;
    taxable_value_paise: number;
    cgst_paise: number;
    sgst_paise: number;
    igst_paise: number;
  }>>();
  for (const item of groupedCnRateRows) {
    const list = cnItemsByNoteId.get(item.credit_note_id) ?? [];
    list.push({
      tax_rate_percentage: item.tax_rate_percentage,
      taxable_value_paise: Number(item.taxable_value_paise),
      cgst_paise: Number(item.cgst_paise),
      sgst_paise: Number(item.sgst_paise),
      igst_paise: Number(item.igst_paise),
    });
    cnItemsByNoteId.set(item.credit_note_id, list);
  }

  for (const row of groupedCnHsnRows) {
    (row.is_b2b ? hsnB2bSummary : hsnB2cSummary).subtractCreditNoteLine({
      hsn_sac_code: row.hsn_sac_code,
      description: row.description,
      unit_of_measurement: row.unit_of_measurement,
      quantity: row.quantity,
      tax_rate_percentage: row.tax_rate_percentage,
      taxable_value_paise: Number(row.taxable_value_paise),
      cgst_paise: Number(row.cgst_paise),
      sgst_paise: Number(row.sgst_paise),
      igst_paise: Number(row.igst_paise),
    });
  }

  const cdnrRows: Gstr1CdnrRow[] = [];
  const cdnurRows: Gstr1CdnurRow[] = [];
  let cdnurCount = 0;
  let cdnurTaxablePaise = 0;
  let cdnurTaxPaise = 0;
  let cdnrCount = 0;
  let cdnrTaxablePaise = 0;
  let cdnrTaxPaise = 0;

  let b2cCnTaxablePaise = 0;
  let b2cCnTaxPaise = 0;
  let b2cCnValuePaise = 0;

  let totalActiveCnCgstPaise = 0;
  let totalActiveCnSgstPaise = 0;
  let totalActiveCnIgstPaise = 0;

  for (const cn of rawCreditNotes) {
    if (cn.status === 'voided') continue;

    totalActiveCnCgstPaise += cn.total_cgst_paise;
    totalActiveCnSgstPaise += cn.total_sgst_paise;
    totalActiveCnIgstPaise += cn.total_igst_paise;

    const items = cnItemsByNoteId.get(cn.id) ?? [];
    const isB2B = Boolean(cn.recipient_gstin && cn.recipient_gstin.trim().length === 15);
    const posFormatted = formatPlaceOfSupply(cn.place_of_supply_state_code);
    const noteDateFormatted = formatToGstDateFormat(cn.issue_date);

    // Group credit note line items by tax_rate_percentage
    const rateGroups = new Map<
      number,
      { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }
    >();

    for (const item of items) {
      const rate = Number(item.tax_rate_percentage);
      const existing = rateGroups.get(rate) ?? {
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
      };
      existing.taxablePaise += item.taxable_value_paise;
      existing.cgstPaise += item.cgst_paise;
      existing.sgstPaise += item.sgst_paise;
      existing.igstPaise += item.igst_paise;
      rateGroups.set(rate, existing);
    }

    // Fallback if a credit note had no line items stored
    if (rateGroups.size === 0) {
      rateGroups.set(0, {
        taxablePaise: cn.subtotal_paise,
        cgstPaise: cn.total_cgst_paise,
        sgstPaise: cn.total_sgst_paise,
        igstPaise: cn.total_igst_paise,
      });
    }

    if (isB2B) {
      for (const [rate, group] of rateGroups.entries()) {
        cdnrRows.push({
          recipientGstin: cn.recipient_gstin!.trim().toUpperCase(),
          receiverName: cn.receiver_name || 'Registered Recipient',
          noteNumber: cn.credit_note_number,
          noteDate: noteDateFormatted,
          noteType: 'C',
          placeOfSupply: posFormatted,
          reverseCharge: 'N',
          noteSupplyType: 'Regular',
          noteValuePaise: cn.grand_total_paise,
          applicableTaxRatePercent: '',
          ratePercentage: rate,
          taxableValuePaise: group.taxablePaise,
          cessAmountPaise: 0,
        });
      }
      cdnrCount += 1;
      cdnrTaxablePaise += cn.subtotal_paise;
      cdnrTaxPaise += cn.total_tax_paise;
    } else {
      // Unregistered (B2C) credit note. Its GSTR-1 table follows the ORIGINAL invoice (COMP-002):
      //  - original was a large inter-State B2C invoice (B2CL, using the threshold in force on the ORIGINAL invoice date)
      //    -> Table 9B CDNUR (invoice-wise);
      //  - otherwise -> netted out of B2CS (Table 7) for the matching Place of Supply and tax rate.
      const originalWasB2cl =
        cn.place_of_supply_state_code !== business.state_code &&
        isB2clLargeInvoice(cn.original_invoice_grand_total_paise, cn.original_invoice_date);

      for (const [rate, group] of rateGroups.entries()) {
        const groupTaxPaise = group.igstPaise + group.cgstPaise + group.sgstPaise;

        if (originalWasB2cl) {
          cdnurRows.push({
            urType: 'B2CL',
            noteNumber: cn.credit_note_number,
            noteDate: noteDateFormatted,
            documentType: 'C',
            originalInvoiceNumber: cn.original_invoice_number,
            originalInvoiceDate: formatToGstDateFormat(cn.original_invoice_date),
            placeOfSupply: posFormatted,
            noteValuePaise: cn.grand_total_paise,
            applicableTaxRatePercent: '',
            ratePercentage: rate,
            taxableValuePaise: group.taxablePaise,
            cessAmountPaise: 0,
          });
          cdnurTaxablePaise += group.taxablePaise;
          cdnurTaxPaise += groupTaxPaise;
        } else {
          const b2csKey = `${posFormatted}_${rate}`;
          if (!b2csAggregateMap.has(b2csKey)) {
            b2csAggregateMap.set(b2csKey, {
              type: 'OE',
              placeOfSupply: posFormatted,
              applicableTaxRatePercent: '',
              ratePercentage: rate,
              taxableValuePaise: 0,
              cessAmountPaise: 0,
              eCommerceGstin: '',
            });
          }
          const b2csEntry = b2csAggregateMap.get(b2csKey)!;
          b2csEntry.taxableValuePaise -= group.taxablePaise;
          b2csTaxablePaise -= group.taxablePaise;
          b2csTaxPaise -= groupTaxPaise;
        }

        // Every unregistered credit note (CDNUR or netted) reduces the period's outward totals.
        b2cCnTaxablePaise += group.taxablePaise;
        b2cCnTaxPaise += groupTaxPaise;
      }
      if (originalWasB2cl) {
        cdnurCount += 1;
      }
      b2cCnValuePaise += cn.grand_total_paise;
    }
  }

  const b2csRows = Array.from(b2csAggregateMap.values()).sort((a, b) => {
    const posDiff = a.placeOfSupply.localeCompare(b.placeOfSupply);
    if (posDiff !== 0) return posDiff;
    return a.ratePercentage - b.ratePercentage;
  });

  const hsnB2bRows: Gstr1HsnRow[] = hsnB2bSummary.rows();
  const hsnB2cRows: Gstr1HsnRow[] = hsnB2cSummary.rows();

  // 7. Build Documents Issued (Table 13). MONEY-07: one row PER SERIES (a monthly / daily reset or a changed format
  //    or prefix starts a new series), "from"/"to" by counter, not by date (lib/reports/document-series.ts).
  const docRows: Gstr1DocRow[] = [];
  const toDocRow = (natureOfDocument: string) => (range: DocumentSeriesRange): Gstr1DocRow => ({
    natureOfDocument,
    srNoFrom: range.from,
    srNoTo: range.to,
    totalNumber: range.total,
    cancelled: range.cancelled,
    netIssued: range.total - range.cancelled,
  });
  docRows.push(
    ...groupDocumentSeries(
      rawInvoices.map((inv) => ({ number: inv.invoice_number ?? '', cancelled: false })),
      business.invoice_number_format,
    ).map(toDocRow('Invoices for outward supply')),
  );
  docRows.push(
    ...groupDocumentSeries(
      rawCreditNotes.map((cn) => ({ number: cn.credit_note_number ?? '', cancelled: cn.status === 'voided' })),
    ).map(toDocRow('Credit Note')),
  );

  // 8. Aggregate executive period totals
  let totalTaxablePaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;
  let totalIgstPaise = 0;
  let totalTaxPaise = 0;
  let totalInvoiceValuePaise = 0;

  for (const inv of rawInvoices) {
    totalTaxablePaise += inv.subtotal_paise;
    totalCgstPaise += inv.total_cgst_paise;
    totalSgstPaise += inv.total_sgst_paise;
    totalIgstPaise += inv.total_igst_paise;
    totalTaxPaise += inv.total_tax_paise;
    totalInvoiceValuePaise += inv.grand_total_paise;
  }

  // Deduct B2C credit notes from outward taxable/tax totals (CDNR is subtracted separately in buildGstr1Workbook)
  totalTaxablePaise -= b2cCnTaxablePaise;
  totalTaxPaise -= b2cCnTaxPaise;
  totalInvoiceValuePaise -= b2cCnValuePaise;

  // Deduct all active credit note tax components for accurate GSTR-3B tax liability breakdown
  totalCgstPaise -= totalActiveCnCgstPaise;
  totalSgstPaise -= totalActiveCnSgstPaise;
  totalIgstPaise -= totalActiveCnIgstPaise;

  return {
    business: {
      legal_name: business.legal_name,
      trade_name: business.trade_name,
      gstin: business.gstin ?? '',
      state_code: business.state_code
    },
    label: input.label,
    startDate: input.startDate,
    endDate: input.endDate,
    b2b: b2bRows,
    b2cl: b2clRows,
    b2cs: b2csRows,
    cdnr: cdnrRows,
    cdnur: cdnurRows,
    hsnB2b: hsnB2bRows,
    hsnB2c: hsnB2cRows,
    docs: docRows,
    summary: {
      b2bCount: b2bInvoiceNumbers.size,
      b2bTaxablePaise,
      b2bTaxPaise,
      b2clCount: b2clInvoiceNumbers.size,
      b2clTaxablePaise,
      b2clTaxPaise,
      b2csCount: b2csRows.length,
      b2csTaxablePaise,
      b2csTaxPaise,
      cdnrCount,
      cdnrTaxablePaise,
      cdnrTaxPaise,
      cdnurCount,
      cdnurTaxablePaise,
      cdnurTaxPaise,
      totalTaxablePaise,
      totalCgstPaise,
      totalSgstPaise,
      totalIgstPaise,
      totalTaxPaise,
      totalInvoiceValuePaise
    }
  };
}

const runGetGstr1ExportData = createAuthenticatedAction(exportRangeSchema, async (input, context) => {
  const businessId = context.appUser.business_id;
  if (!businessId) {
    throw new ActionError('Your account is not linked to a business profile.', {
      code: 'NO_BUSINESS_LINKED',
    });
  }

  const [business] = await db
    .select({
      id: businesses.id,
      legal_name: businesses.legal_name,
      trade_name: businesses.trade_name,
      gstin: businesses.gstin,
      state_code: businesses.state_code,
      invoice_number_format: businesses.invoice_number_format,
    })
    .from(businesses)
    .where(eq(businesses.id, businessId));

  if (!business) {
    throw new ActionError('Business profile not found.', {
      code: 'NOT_FOUND',
    });
  }

  return buildGstr1ExportData(business, input);
}, 'get-gstr1-data');

export async function getGstr1ExportData(input: unknown) {
  'use server';
  return runGetGstr1ExportData(input);
}
