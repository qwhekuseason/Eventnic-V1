ALTER TABLE "enquiries" ADD COLUMN "status" text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payout_pesewas" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "organizer_profile" jsonb;--> statement-breakpoint
CREATE INDEX "contact_messages_created_idx" ON "contact_messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "withdrawal_requests_status_idx" ON "withdrawal_requests" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_status" CHECK ("enquiries"."status" in ('new', 'read', 'replied'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payout" CHECK ("orders"."payout_pesewas" is null or ("orders"."payout_pesewas" >= 0 and "orders"."payout_pesewas" <= "orders"."subtotal_pesewas"));--> statement-breakpoint
-- The organizer's share of orders taken before this column existed (default fees: 2.5% tickets, 10% votes).
UPDATE orders o SET payout_pesewas = CASE
    WHEN e.fee_mode = 'organizer'
      THEN o.subtotal_pesewas - round(o.subtotal_pesewas * (CASE o.kind WHEN 'vote' THEN 10 ELSE 2.5 END) / 100.0)::integer
    ELSE o.subtotal_pesewas
  END
FROM events e
WHERE e.id = o.event_id AND o.kind IN ('ticket', 'vote') AND o.payout_pesewas IS NULL;
--> statement-breakpoint
-- Vendors mark their enquiries read or replied; nothing else about an enquiry can change.
CREATE OR REPLACE FUNCTION app.guard_enquiries() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_staff() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'new' THEN
    RAISE EXCEPTION 'new enquiries start unread' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (
       NEW.listing_id IS DISTINCT FROM OLD.listing_id
    OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
    OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.phone IS DISTINCT FROM OLD.phone
    OR NEW.event_date IS DISTINCT FROM OLD.event_date
    OR NEW.message IS DISTINCT FROM OLD.message
    OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'only the status of an enquiry can change' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER enquiries_guard BEFORE INSERT OR UPDATE ON enquiries FOR EACH ROW EXECUTE FUNCTION app.guard_enquiries();
--> statement-breakpoint
CREATE POLICY enquiries_update ON enquiries FOR UPDATE TO eventnic_app
  USING (vendor_id = app.uid() OR app.is_staff()) WITH CHECK (vendor_id = app.uid() OR app.is_staff());
--> statement-breakpoint
-- Withdrawals move pending → approved → paid, or to rejected; finished requests never change again.
CREATE OR REPLACE FUNCTION app.guard_withdrawal_updates() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organizer_id IS DISTINCT FROM OLD.organizer_id
     OR NEW.amount_pesewas IS DISTINCT FROM OLD.amount_pesewas
     OR NEW.destination IS DISTINCT FROM OLD.destination THEN
    RAISE EXCEPTION 'a withdrawal request''s amount and destination are fixed' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'paid', 'rejected'))
    OR (OLD.status = 'approved' AND NEW.status IN ('paid', 'rejected'))) THEN
    RAISE EXCEPTION 'a % withdrawal cannot become %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER withdrawal_requests_update_guard BEFORE UPDATE ON withdrawal_requests FOR EACH ROW EXECUTE FUNCTION app.guard_withdrawal_updates();
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO eventnic_app;
--> statement-breakpoint
-- Listings start as drafts and reach the review queue only once the listing fee is settled.
CREATE OR REPLACE FUNCTION app.guard_listings() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_staff() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.paid OR NEW.approved_at IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL OR NEW.submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'new listings start as drafts' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.paid IS DISTINCT FROM OLD.paid
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
     OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft', 'pending_review', 'archived')) THEN
    RAISE EXCEPTION 'only an admin can approve, reject or mark a listing as paid' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'pending_review' AND OLD.status IS DISTINCT FROM 'pending_review' AND NOT NEW.paid THEN
    RAISE EXCEPTION 'pay the listing fee before sending a listing for review' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
