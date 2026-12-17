-- Row-level security for Eventnic.
--
-- Every API request runs in a transaction that does:
--   SET LOCAL ROLE eventnic_app;
--   SELECT set_config('app.user_id', '<uuid or empty>', true), set_config('app.role', '<role>', true);
-- eventnic_app has no BYPASSRLS and owns nothing, so these policies always apply to it,
-- even if the API happens to connect with the owner connection string.
--
-- app.role values: 'anon' (signed out), a user_role value ('ADMIN', 'ORGANIZER', ...),
-- or 'system' (server-only work: auth flows, payment finalisation, webhooks, USSD).
-- The role is set by the server from the session row, never from client input.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eventnic_app') THEN
    CREATE ROLE eventnic_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT eventnic_app TO CURRENT_USER;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO eventnic_app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO eventnic_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO eventnic_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Request context helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('app.role', true), ''), 'anon')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_system() RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT app.role() = 'system' $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_staff() RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT app.role() IN ('system', 'ADMIN') $$;
--> statement-breakpoint

-- SECURITY DEFINER lookups run as the table owner, so they can read rows the caller cannot
-- see without recursing into RLS. Each returns only a boolean or the caller's own email.
CREATE OR REPLACE FUNCTION app.user_email() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT email FROM users WHERE id = app.uid()
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.can_manage_event(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT app.is_staff()
      OR EXISTS (SELECT 1 FROM events e WHERE e.id = eid AND e.organizer_id = app.uid())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.event_is_public(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM events e WHERE e.id = eid AND e.status IN ('published', 'ended'))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.nominations_open(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM events e
    WHERE e.id = eid AND e.status = 'published' AND e.nominations_open
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.listing_accepts_enquiry(lid uuid, vid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM marketplace_listings l
    WHERE l.id = lid AND l.owner_id = vid AND l.status = 'approved'
  )
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO eventnic_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','auth_identities','sessions','one_time_codes','recovery_codes','events','ticket_tiers',
    'voting_categories','nominees','orders','tickets','votes','nominations','withdrawal_requests',
    'broadcasts','marketplace_listings','enquiries','contact_messages','newsletter_subscribers',
    'platform_settings'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t || '_touch', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Column guards: RLS decides which rows a caller may write; these triggers decide which
-- columns. They raise insufficient_privilege (42501) so the API maps them to 403.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.guard_users() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_system() THEN RETURN NEW; END IF;
  IF NEW.balance_pesewas IS DISTINCT FROM OLD.balance_pesewas
     OR NEW.password_hash IS DISTINCT FROM OLD.password_hash
     OR NEW.totp_secret_enc IS DISTINCT FROM OLD.totp_secret_enc
     OR NEW.totp_enabled_at IS DISTINCT FROM OLD.totp_enabled_at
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
--> statement-breakpoint
CREATE TRIGGER users_guard BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION app.guard_users();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.guard_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_staff() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('draft', 'pending') THEN
      RAISE EXCEPTION 'new events start as draft or pending review' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.organizer_id IS DISTINCT FROM OLD.organizer_id THEN
    RAISE EXCEPTION 'an event cannot change organizer' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status IN ('draft', 'rejected') AND NEW.status = 'pending')
    OR (OLD.status = 'pending' AND NEW.status = 'draft')
    OR (OLD.status = 'published' AND NEW.status = 'ended')) THEN
    RAISE EXCEPTION 'only an admin can move an event from % to %', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;
  IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
    RAISE EXCEPTION 'only an admin can set a rejection reason' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER events_guard BEFORE INSERT OR UPDATE ON events FOR EACH ROW EXECUTE FUNCTION app.guard_events();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.guard_ticket_tiers() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_system() THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND NEW.sold <> 0)
     OR (TG_OP = 'UPDATE' AND (NEW.sold IS DISTINCT FROM OLD.sold OR NEW.event_id IS DISTINCT FROM OLD.event_id)) THEN
    RAISE EXCEPTION 'ticket sales are recorded by the payment service' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ticket_tiers_guard BEFORE INSERT OR UPDATE ON ticket_tiers FOR EACH ROW EXECUTE FUNCTION app.guard_ticket_tiers();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.guard_nominees() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_system() THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND NEW.vote_count <> 0)
     OR (TG_OP = 'UPDATE' AND NEW.vote_count IS DISTINCT FROM OLD.vote_count) THEN
    RAISE EXCEPTION 'vote counts are recorded by the voting service' USING ERRCODE = '42501';
  END IF;
  -- A nominee editing their own profile may only touch the description and photo.
  IF TG_OP = 'UPDATE' AND NOT app.can_manage_event(OLD.event_id) AND (
       NEW.name IS DISTINCT FROM OLD.name
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.code IS DISTINCT FROM OLD.code
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.event_id IS DISTINCT FROM OLD.event_id
    OR NEW.category_id IS DISTINCT FROM OLD.category_id) THEN
    RAISE EXCEPTION 'nominees can only change their description and photo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER nominees_guard BEFORE INSERT OR UPDATE ON nominees FOR EACH ROW EXECUTE FUNCTION app.guard_nominees();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.guard_tickets() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_system() THEN RETURN NEW; END IF;
  -- Organizers and admins may only check tickets in (or undo a check-in).
  IF (to_jsonb(NEW) - 'checked_in_at' - 'checked_in_by' - 'updated_at')
     IS DISTINCT FROM (to_jsonb(OLD) - 'checked_in_at' - 'checked_in_by' - 'updated_at') THEN
    RAISE EXCEPTION 'only check-in fields can be changed on a ticket' USING ERRCODE = '42501';
  END IF;
  IF NEW.checked_in_at IS NOT NULL AND NEW.checked_in_by IS DISTINCT FROM app.uid() THEN
    RAISE EXCEPTION 'check-in must be recorded as the signed-in user' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER tickets_guard BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION app.guard_tickets();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.guard_listings() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_staff() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('draft', 'pending_review') OR NEW.paid OR NEW.approved_at IS NOT NULL THEN
      RAISE EXCEPTION 'new listings start as draft or pending review' USING ERRCODE = '42501';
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
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER marketplace_listings_guard BEFORE INSERT OR UPDATE ON marketplace_listings FOR EACH ROW EXECUTE FUNCTION app.guard_listings();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.guard_withdrawals() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.is_staff() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND (NEW.status <> 'pending' OR NEW.processed_by IS NOT NULL OR NEW.admin_note IS NOT NULL) THEN
    RAISE EXCEPTION 'withdrawal requests start as pending' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER withdrawal_requests_guard BEFORE INSERT ON withdrawal_requests FOR EACH ROW EXECUTE FUNCTION app.guard_withdrawals();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Policies. Tables without a policy for a command deny it (RLS default-deny).
-- ---------------------------------------------------------------------------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY users_select ON users FOR SELECT TO eventnic_app USING (id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY users_insert ON users FOR INSERT TO eventnic_app WITH CHECK (app.is_staff());
--> statement-breakpoint
CREATE POLICY users_update ON users FOR UPDATE TO eventnic_app USING (id = app.uid() OR app.is_staff()) WITH CHECK (id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY users_delete ON users FOR DELETE TO eventnic_app USING (app.is_system());
--> statement-breakpoint

-- Credentials are only ever touched by the sign-in service.
ALTER TABLE auth_identities ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY auth_identities_system ON auth_identities FOR ALL TO eventnic_app USING (app.is_system()) WITH CHECK (app.is_system());
--> statement-breakpoint
ALTER TABLE one_time_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY one_time_codes_system ON one_time_codes FOR ALL TO eventnic_app USING (app.is_system()) WITH CHECK (app.is_system());
--> statement-breakpoint
ALTER TABLE recovery_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY recovery_codes_system ON recovery_codes FOR ALL TO eventnic_app USING (app.is_system()) WITH CHECK (app.is_system());
--> statement-breakpoint
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY sessions_system ON sessions FOR ALL TO eventnic_app USING (app.is_system()) WITH CHECK (app.is_system());
--> statement-breakpoint
-- Users can list and revoke their own sessions ("sign out other devices").
CREATE POLICY sessions_own_select ON sessions FOR SELECT TO eventnic_app USING (user_id = app.uid());
--> statement-breakpoint
CREATE POLICY sessions_own_delete ON sessions FOR DELETE TO eventnic_app USING (user_id = app.uid());
--> statement-breakpoint

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY events_select ON events FOR SELECT TO eventnic_app
  USING (status IN ('published', 'ended') OR organizer_id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY events_insert ON events FOR INSERT TO eventnic_app
  WITH CHECK (app.is_staff() OR (app.role() = 'ORGANIZER' AND organizer_id = app.uid()));
--> statement-breakpoint
CREATE POLICY events_update ON events FOR UPDATE TO eventnic_app
  USING (organizer_id = app.uid() OR app.is_staff())
  WITH CHECK (organizer_id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY events_delete ON events FOR DELETE TO eventnic_app
  USING (app.is_staff() OR (organizer_id = app.uid() AND status IN ('draft', 'pending', 'rejected')));
--> statement-breakpoint

ALTER TABLE ticket_tiers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ticket_tiers_select ON ticket_tiers FOR SELECT TO eventnic_app
  USING (app.event_is_public(event_id) OR app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY ticket_tiers_write ON ticket_tiers FOR ALL TO eventnic_app
  USING (app.can_manage_event(event_id)) WITH CHECK (app.can_manage_event(event_id));
--> statement-breakpoint

ALTER TABLE voting_categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY voting_categories_select ON voting_categories FOR SELECT TO eventnic_app
  USING (app.event_is_public(event_id) OR app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY voting_categories_write ON voting_categories FOR ALL TO eventnic_app
  USING (app.can_manage_event(event_id)) WITH CHECK (app.can_manage_event(event_id));
--> statement-breakpoint

ALTER TABLE nominees ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY nominees_select ON nominees FOR SELECT TO eventnic_app
  USING (app.event_is_public(event_id) OR app.can_manage_event(event_id) OR user_id = app.uid());
--> statement-breakpoint
CREATE POLICY nominees_write ON nominees FOR ALL TO eventnic_app
  USING (app.can_manage_event(event_id)) WITH CHECK (app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY nominees_self_update ON nominees FOR UPDATE TO eventnic_app
  USING (user_id = app.uid()) WITH CHECK (user_id = app.uid());
--> statement-breakpoint

-- Orders are priced and written only by the server's payment path.
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY orders_select ON orders FOR SELECT TO eventnic_app
  USING (user_id = app.uid() OR (event_id IS NOT NULL AND app.can_manage_event(event_id)) OR app.is_staff());
--> statement-breakpoint
CREATE POLICY orders_system ON orders FOR ALL TO eventnic_app USING (app.is_system()) WITH CHECK (app.is_system());
--> statement-breakpoint

ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tickets_select ON tickets FOR SELECT TO eventnic_app
  USING (user_id = app.uid()
      OR (holder_email IS NOT NULL AND holder_email = app.user_email())
      OR app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY tickets_insert ON tickets FOR INSERT TO eventnic_app WITH CHECK (app.is_system());
--> statement-breakpoint
CREATE POLICY tickets_check_in ON tickets FOR UPDATE TO eventnic_app
  USING (app.can_manage_event(event_id)) WITH CHECK (app.can_manage_event(event_id));
--> statement-breakpoint

ALTER TABLE votes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY votes_select ON votes FOR SELECT TO eventnic_app
  USING (user_id = app.uid() OR app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY votes_insert ON votes FOR INSERT TO eventnic_app WITH CHECK (app.is_system());
--> statement-breakpoint

ALTER TABLE nominations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY nominations_insert ON nominations FOR INSERT TO eventnic_app
  WITH CHECK (app.can_manage_event(event_id) OR (status = 'pending' AND app.nominations_open(event_id)));
--> statement-breakpoint
CREATE POLICY nominations_manage ON nominations FOR ALL TO eventnic_app
  USING (app.can_manage_event(event_id)) WITH CHECK (app.can_manage_event(event_id));
--> statement-breakpoint

ALTER TABLE withdrawal_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY withdrawal_requests_select ON withdrawal_requests FOR SELECT TO eventnic_app
  USING (organizer_id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY withdrawal_requests_insert ON withdrawal_requests FOR INSERT TO eventnic_app
  WITH CHECK (app.is_staff() OR (app.role() = 'ORGANIZER' AND organizer_id = app.uid()));
--> statement-breakpoint
CREATE POLICY withdrawal_requests_update ON withdrawal_requests FOR UPDATE TO eventnic_app
  USING (app.is_staff()) WITH CHECK (app.is_staff());
--> statement-breakpoint

ALTER TABLE broadcasts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY broadcasts_select ON broadcasts FOR SELECT TO eventnic_app USING (app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT TO eventnic_app
  WITH CHECK (app.can_manage_event(event_id) AND (sent_by = app.uid() OR app.is_system()));
--> statement-breakpoint

ALTER TABLE marketplace_listings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY marketplace_listings_select ON marketplace_listings FOR SELECT TO eventnic_app
  USING (status = 'approved' OR owner_id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY marketplace_listings_insert ON marketplace_listings FOR INSERT TO eventnic_app
  WITH CHECK (app.is_staff() OR (app.role() = 'VENDOR' AND owner_id = app.uid()));
--> statement-breakpoint
CREATE POLICY marketplace_listings_update ON marketplace_listings FOR UPDATE TO eventnic_app
  USING (owner_id = app.uid() OR app.is_staff()) WITH CHECK (owner_id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY marketplace_listings_delete ON marketplace_listings FOR DELETE TO eventnic_app
  USING (owner_id = app.uid() OR app.is_staff());
--> statement-breakpoint

ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY enquiries_insert ON enquiries FOR INSERT TO eventnic_app
  WITH CHECK (app.listing_accepts_enquiry(listing_id, vendor_id));
--> statement-breakpoint
CREATE POLICY enquiries_select ON enquiries FOR SELECT TO eventnic_app USING (vendor_id = app.uid() OR app.is_staff());
--> statement-breakpoint
CREATE POLICY enquiries_delete ON enquiries FOR DELETE TO eventnic_app USING (vendor_id = app.uid() OR app.is_staff());
--> statement-breakpoint

ALTER TABLE contact_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY contact_messages_insert ON contact_messages FOR INSERT TO eventnic_app WITH CHECK (handled_at IS NULL);
--> statement-breakpoint
CREATE POLICY contact_messages_staff ON contact_messages FOR ALL TO eventnic_app USING (app.is_staff()) WITH CHECK (app.is_staff());
--> statement-breakpoint

ALTER TABLE newsletter_subscribers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY newsletter_subscribers_insert ON newsletter_subscribers FOR INSERT TO eventnic_app WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY newsletter_subscribers_staff ON newsletter_subscribers FOR ALL TO eventnic_app USING (app.is_staff()) WITH CHECK (app.is_staff());
--> statement-breakpoint

ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_settings_select ON platform_settings FOR SELECT TO eventnic_app USING (true);
--> statement-breakpoint
CREATE POLICY platform_settings_write ON platform_settings FOR ALL TO eventnic_app USING (app.is_staff()) WITH CHECK (app.is_staff());
