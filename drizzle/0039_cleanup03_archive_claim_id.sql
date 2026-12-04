ALTER TABLE "invoices" ADD COLUMN "archival_claim_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "archival_claim_id" uuid;--> statement-breakpoint
-- Keep the finalized-document guards and allow workers to update the claim ID.
CREATE OR REPLACE FUNCTION public.bm_guard_invoices() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  mutable_cols CONSTANT text[] := ARRAY['payment_status','refund_due_paise','pdf_storage_key','archival_status','archival_attempts','archived_at','emailed_at','email_send_count','updated_at','archival_claimed_at','archival_claim_id','reminder_count','last_reminder_at'];
  changed_cols text;
BEGIN
  IF OLD.lifecycle_status::text <> 'finalized' THEN
    -- Drafts are freely editable/deletable; the draft -> finalized transition is allowed here.
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'BM_IMMUTABLE_RECORD: finalized invoice % cannot be deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  SELECT string_agg(k, ', ' ORDER BY k) INTO changed_cols
  FROM jsonb_object_keys(to_jsonb(NEW)) AS k
  WHERE k <> ALL (mutable_cols)
    AND (to_jsonb(NEW) -> k) IS DISTINCT FROM (to_jsonb(OLD) -> k);

  IF changed_cols IS NOT NULL THEN
    RAISE EXCEPTION 'BM_IMMUTABLE_RECORD: finalized invoice % cannot change column(s): %', OLD.id, changed_cols
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$fn$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.bm_guard_credit_notes() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  mutable_cols CONSTANT text[] := ARRAY['status','voided_at','voided_by','void_reason','void_notes','pdf_storage_key','updated_at','archival_status','archival_attempts','archived_at','archival_claimed_at','archival_claim_id'];
  changed_cols text;
BEGIN
  IF OLD.lifecycle_status::text <> 'finalized' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'BM_IMMUTABLE_RECORD: finalized credit note % cannot be deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  SELECT string_agg(k, ', ' ORDER BY k) INTO changed_cols
  FROM jsonb_object_keys(to_jsonb(NEW)) AS k
  WHERE k <> ALL (mutable_cols)
    AND (to_jsonb(NEW) -> k) IS DISTINCT FROM (to_jsonb(OLD) -> k);

  IF changed_cols IS NOT NULL THEN
    RAISE EXCEPTION 'BM_IMMUTABLE_RECORD: finalized credit note % cannot change column(s): %', OLD.id, changed_cols
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$fn$;
