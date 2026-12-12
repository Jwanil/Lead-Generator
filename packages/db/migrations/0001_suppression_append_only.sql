-- Suppression is permanent (AGENTS.md hard rule 4): reject any UPDATE or DELETE.
CREATE FUNCTION suppression_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'suppression is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER suppression_no_update_delete
BEFORE UPDATE OR DELETE ON suppression
FOR EACH ROW EXECUTE FUNCTION suppression_append_only();--> statement-breakpoint
-- Block TRUNCATE too (row triggers do not fire for it).
CREATE TRIGGER suppression_no_truncate
BEFORE TRUNCATE ON suppression
FOR EACH STATEMENT EXECUTE FUNCTION suppression_append_only();
