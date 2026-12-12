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
--> statement-breakpoint
-- Places terms: places-sourced fields are refreshed on a schedule and never exported.
COMMENT ON TABLE company IS 'Fields with source places (name, phone_e164, address_text) are refreshed on a schedule, never exported, and never treated as permanent (Google Places terms).';--> statement-breakpoint
COMMENT ON COLUMN company.name IS 'places-sourced: refreshed on a schedule, never exported';--> statement-breakpoint
COMMENT ON COLUMN company.phone_e164 IS 'places-sourced: refreshed on a schedule, never exported';--> statement-breakpoint
COMMENT ON COLUMN company.address_text IS 'places-sourced: refreshed on a schedule, never exported';
