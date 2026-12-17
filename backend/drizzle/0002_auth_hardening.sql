ALTER TABLE "users" ADD COLUMN "totp_last_step" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "failed_logins" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "one_time_codes_hash_idx" ON "one_time_codes" USING btree ("code_hash");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_failed_logins_nonneg" CHECK ("users"."failed_logins" >= 0);--> statement-breakpoint
-- Sign-in bookkeeping columns are written only by the sign-in service (system role).
CREATE OR REPLACE FUNCTION app.guard_users() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_system() THEN RETURN NEW; END IF;
  IF NEW.balance_pesewas IS DISTINCT FROM OLD.balance_pesewas
     OR NEW.password_hash IS DISTINCT FROM OLD.password_hash
     OR NEW.totp_secret_enc IS DISTINCT FROM OLD.totp_secret_enc
     OR NEW.totp_enabled_at IS DISTINCT FROM OLD.totp_enabled_at
     OR NEW.totp_last_step IS DISTINCT FROM OLD.totp_last_step
     OR NEW.failed_logins IS DISTINCT FROM OLD.failed_logins
     OR NEW.locked_until IS DISTINCT FROM OLD.locked_until
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.phone IS DISTINCT FROM OLD.phone
     OR NEW.email_verified_at IS DISTINCT FROM OLD.email_verified_at
     OR NEW.phone_verified_at IS DISTINCT FROM OLD.phone_verified_at THEN
    RAISE EXCEPTION 'these account fields can only be changed through the sign-in service'
      USING ERRCODE = '42501';
  END IF;
  IF app.role() <> 'ADMIN' AND (
       NEW.role IS DISTINCT FROM OLD.role
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.verification_status IS DISTINCT FROM OLD.verification_status) THEN
    RAISE EXCEPTION 'only an admin can change role, status or verification'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
