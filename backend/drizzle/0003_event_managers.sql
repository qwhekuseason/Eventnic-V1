CREATE TABLE "event_managers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"role" text DEFAULT 'co-admin' NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_managers_email_lower" CHECK ("event_managers"."email" = lower("event_managers"."email"))
);
--> statement-breakpoint
ALTER TABLE "event_managers" ADD CONSTRAINT "event_managers_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_managers" ADD CONSTRAINT "event_managers_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_managers_event_email_key" ON "event_managers" USING btree ("event_id","email");--> statement-breakpoint
CREATE INDEX "event_managers_email_idx" ON "event_managers" USING btree ("email");--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "latitude";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "longitude";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON event_managers TO eventnic_app;
--> statement-breakpoint
CREATE TRIGGER event_managers_touch BEFORE UPDATE ON event_managers FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
-- Co-organizers (matched by the signed-in user's email) can manage the event like its owner.
CREATE OR REPLACE FUNCTION app.can_manage_event(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT app.is_staff()
      OR EXISTS (SELECT 1 FROM events e WHERE e.id = eid AND e.organizer_id = app.uid())
      OR EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = eid AND app.uid() IS NOT NULL AND m.email = app.user_email()
      )
$$;
--> statement-breakpoint
-- Only the owner (or staff) decides who co-organizes.
CREATE OR REPLACE FUNCTION app.owns_event(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT app.is_staff() OR EXISTS (SELECT 1 FROM events e WHERE e.id = eid AND e.organizer_id = app.uid())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.owns_event(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.owns_event(uuid) TO eventnic_app;
--> statement-breakpoint
ALTER TABLE event_managers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY event_managers_select ON event_managers FOR SELECT TO eventnic_app USING (app.can_manage_event(event_id));
--> statement-breakpoint
CREATE POLICY event_managers_write ON event_managers FOR ALL TO eventnic_app
  USING (app.owns_event(event_id)) WITH CHECK (app.owns_event(event_id));
--> statement-breakpoint
DROP POLICY events_select ON events;
--> statement-breakpoint
-- organizer_id is checked on the row itself first: a just-inserted event isn't visible yet to
-- the lookup inside can_manage_event, and INSERT … RETURNING must still be allowed to read it.
CREATE POLICY events_select ON events FOR SELECT TO eventnic_app
  USING (status IN ('published', 'ended') OR organizer_id = app.uid() OR app.can_manage_event(id));
--> statement-breakpoint
DROP POLICY events_update ON events;
--> statement-breakpoint
CREATE POLICY events_update ON events FOR UPDATE TO eventnic_app
  USING (organizer_id = app.uid() OR app.can_manage_event(id))
  WITH CHECK (organizer_id = app.uid() OR app.can_manage_event(id));
