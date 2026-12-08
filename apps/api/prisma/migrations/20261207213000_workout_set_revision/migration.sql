-- Existing and newly created sets start at revision zero.
-- Retain the database-owned increment across application rollback and legacy writes.
BEGIN;
ALTER TABLE "workout_sets" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "workout_sets" ADD CONSTRAINT "workout_sets_revision_nonnegative" CHECK ("revision" >= 0);

CREATE FUNCTION "advance_workout_set_revision"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW."revision" := OLD."revision" + 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "workout_set_revision_advance"
BEFORE UPDATE ON "workout_sets"
FOR EACH ROW EXECUTE FUNCTION "advance_workout_set_revision"();
COMMIT;
