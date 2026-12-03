import { pgTable, text, varchar, timestamp, uuid, check, integer, jsonb } from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { registrationTypeEnum, gstRateTypeEnum } from './enums'; // I will create an enums file
import type { StoredInvoiceDisplayPrefs } from './_display_prefs';
import { users } from './users';
import { customers } from './customers';
import { products } from './products';
import { financialYears } from './financial_years';
import { invoices } from './invoices';
import { creditNotes } from './credit_notes';
import { payments } from './payments';
import { auditLog } from './audit_log';
import { inList } from './_check-helpers';
import {
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_STATUSES,
  INVOICE_TEMPLATE_IDS,
  GST_FILING_FREQUENCIES,
  type GstFilingFrequency,
  type SubscriptionPlanValue,
  type SubscriptionStatusValue,
  type InvoiceTemplateValue,
} from '../domain-values';

export const businesses = pgTable('businesses', {
  id: uuid('id').primaryKey().defaultRandom(),
  legal_name: text('legal_name').notNull(),
  trade_name: text('trade_name'),
  gstin: varchar('gstin', { length: 15 }).notNull().unique(),
  pan: varchar('pan', { length: 10 }),
  registration_type: registrationTypeEnum('registration_type').notNull().default('regular'),
  address_line1: text('address_line1').notNull(),
  address_line2: text('address_line2'),
  city: text('city').notNull(),
  state_code: varchar('state_code', { length: 2 }).notNull(),
  pincode: varchar('pincode', { length: 6 }).notNull(),
  phone: text('phone'),
  email: text('email'),
  logo_storage_key: text('logo_storage_key'),
  signature_storage_key: text('signature_storage_key'),
  bank_account_name: text('bank_account_name'),
  bank_account_number: text('bank_account_number'),
  bank_ifsc: text('bank_ifsc'),
  bank_name: text('bank_name'),
  invoice_terms: text('invoice_terms').notNull().default('1. Goods once sold will not be taken back.\n2. Payment to be made within 30 days from the date of invoice.\n3. Interest @ 24% per annum will be charged on overdue invoices until payment is received.'),
  invoice_number_format: text('invoice_number_format').notNull().default('INV-{DD}/{MM}/{YY}/{SEQ:3}'),
  invoice_display_prefs: jsonb('invoice_display_prefs').$type<StoredInvoiceDisplayPrefs>().notNull().default({}),
  default_invoice_template: text('default_invoice_template').$type<InvoiceTemplateValue>().notNull().default('template_1'),
  credit_note_number_prefix: text('credit_note_number_prefix').notNull().default('CN'),
  payment_due_days: integer('payment_due_days').notNull().default(30),
  nature_of_business: text('nature_of_business'),
  invoice_tagline: text('invoice_tagline'),
  alternate_phone: text('alternate_phone'),
  // Default calculation preference for the business's line items (inclusive vs exclusive)
  default_gst_rate_type: gstRateTypeEnum('default_gst_rate_type').notNull().default('exclusive'),
  subscription_plan: text('subscription_plan').$type<SubscriptionPlanValue>().notNull().default('trial'),
  subscription_status: text('subscription_status').$type<SubscriptionStatusValue>().notNull().default('trial'),
  trial_ends_at: timestamp('trial_ends_at', { withTimezone: true }),
  subscription_activated_at: timestamp('subscription_activated_at', { withTimezone: true }),
  subscription_ends_at: timestamp('subscription_ends_at', { withTimezone: true }),
  active_utr_no: text('active_utr_no'),
  // Feature C: how often this business files GSTR-1/3B (NULL = not chosen yet). Drives GST deadline reminders.
  gst_filing_frequency: text('gst_filing_frequency').$type<GstFilingFrequency>(),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, (table) => [
  check('businesses_gstin_length', sql`length(${table.gstin}) = 15`),
  check('businesses_invoice_display_prefs_object', sql`jsonb_typeof(${table.invoice_display_prefs}) = 'object'`),
  // DB-004: CHECK constraints for state columns
  check('businesses_subscription_plan_valid', inList(table.subscription_plan, SUBSCRIPTION_PLANS)),
  check('businesses_subscription_status_valid', inList(table.subscription_status, SUBSCRIPTION_STATUSES)),
  check('businesses_default_invoice_template_valid', inList(table.default_invoice_template, INVOICE_TEMPLATE_IDS)),
  check('businesses_gst_filing_frequency_valid', sql`${table.gst_filing_frequency} IS NULL OR ${inList(table.gst_filing_frequency, GST_FILING_FREQUENCIES)}`)
]);

/** Workspace business data. The active payment reference belongs to owner billing. */
export type CurrentBusiness = Omit<typeof businesses.$inferSelect, 'active_utr_no'>;

// MVP supports one row in this table (single business/GSTIN), but the schema itself is not artificially restricted to one row, so multi-business support is possible later without a schema rewrite.

export const businessesRelations = relations(businesses, ({ many }) => ({
  users: many(users),
  customers: many(customers),
  products: many(products),
  financialYears: many(financialYears),
  invoices: many(invoices),
  creditNotes: many(creditNotes),
  payments: many(payments),
  auditLog: many(auditLog)
}));
