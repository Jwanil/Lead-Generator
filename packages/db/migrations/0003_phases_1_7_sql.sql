-- Live dashboard updates (ARCHITECTURE §10): every activity row is announced on the
-- `leadgen_activity` channel. The web app LISTENs on a dedicated connection and pushes
-- server-sent events. The payload carries ids and the type only, never message content.
CREATE FUNCTION activity_notify() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('leadgen_activity', json_build_object('leadId', NEW.lead_id, 'type', NEW.type)::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER activity_notify_after_insert
AFTER INSERT ON activity
FOR EACH ROW EXECUTE FUNCTION activity_notify();
