ALTER TABLE "nominees" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "nominees" ADD COLUMN "social_link" text;--> statement-breakpoint
CREATE INDEX "nominees_email_idx" ON "nominees" USING btree ("email");--> statement-breakpoint
CREATE INDEX "nominees_phone_idx" ON "nominees" USING btree ("phone");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_voting_priced" CHECK ("events"."status" = 'draft' or not "events"."voting_enabled" or "events"."vote_price_pesewas" > 0);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_ussd_code_format" CHECK ("events"."ussd_code" is null or "events"."ussd_code" ~ '^[A-Z0-9]{3,8}$');--> statement-breakpoint
ALTER TABLE "nominees" ADD CONSTRAINT "nominees_email_lower" CHECK ("nominees"."email" is null or "nominees"."email" = lower("nominees"."email"));--> statement-breakpoint
-- A nominee editing their own card may change only the description, photo and social link.
CREATE OR REPLACE FUNCTION app.guard_nominees() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_system() THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND NEW.vote_count <> 0)
     OR (TG_OP = 'UPDATE' AND NEW.vote_count IS DISTINCT FROM OLD.vote_count) THEN
    RAISE EXCEPTION 'vote counts are recorded by the voting service' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NOT app.can_manage_event(OLD.event_id) AND (
       NEW.name IS DISTINCT FROM OLD.name
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.phone IS DISTINCT FROM OLD.phone
    OR NEW.code IS DISTINCT FROM OLD.code
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.event_id IS DISTINCT FROM OLD.event_id
    OR NEW.category_id IS DISTINCT FROM OLD.category_id) THEN
    RAISE EXCEPTION 'nominees can only change their description, photo and link' USING ERRCODE = '42501';
  END IF;
  -- Organizers may not hand a profile to a specific account; claiming happens at sign-in.
  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'nominee profiles are claimed by signing in' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'nominee profiles are claimed by signing in' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
