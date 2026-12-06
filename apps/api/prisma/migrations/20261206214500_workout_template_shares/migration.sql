-- CreateTable
CREATE TABLE "workout_template_shares" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "relationship_id" TEXT NOT NULL,
    "trainer_id" TEXT NOT NULL,
    "athlete_id" TEXT NOT NULL,
    "revision" VARCHAR(64) NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" TEXT,

    CONSTRAINT "workout_template_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workout_template_shares_template_id_trainer_id_idx" ON "workout_template_shares"("template_id", "trainer_id");

-- CreateIndex
CREATE INDEX "workout_template_shares_relationship_id_trainer_id_athlete__idx" ON "workout_template_shares"("relationship_id", "trainer_id", "athlete_id");

-- CreateIndex
CREATE INDEX "workout_template_shares_athlete_id_revoked_at_granted_at_id_idx" ON "workout_template_shares"("athlete_id", "revoked_at", "granted_at", "id");

-- CreateIndex
CREATE INDEX "workout_template_shares_trainer_id_revoked_at_granted_at_id_idx" ON "workout_template_shares"("trainer_id", "revoked_at", "granted_at", "id");

-- CreateIndex
CREATE INDEX "workout_template_shares_revoked_by_id_idx" ON "workout_template_shares"("revoked_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "workout_template_shares_open_key" ON "workout_template_shares"("template_id", "relationship_id") WHERE (revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "trainer_athletes_id_trainer_id_athlete_id_key" ON "trainer_athletes"("id", "trainer_id", "athlete_id");

-- CreateIndex
CREATE UNIQUE INDEX "workout_templates_id_owner_id_key" ON "workout_templates"("id", "owner_id");

-- AddForeignKey
ALTER TABLE "workout_template_shares" ADD CONSTRAINT "workout_template_shares_template_id_trainer_id_fkey" FOREIGN KEY ("template_id", "trainer_id") REFERENCES "workout_templates"("id", "owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_template_shares" ADD CONSTRAINT "workout_template_shares_relationship_id_trainer_id_athlete_fkey" FOREIGN KEY ("relationship_id", "trainer_id", "athlete_id") REFERENCES "trainer_athletes"("id", "trainer_id", "athlete_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_template_shares" ADD CONSTRAINT "workout_template_shares_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Explicit grant receipts must have distinct parties, canonical revision
-- and an internally consistent revocation audit.
ALTER TABLE "workout_template_shares"
  ADD CONSTRAINT "workout_template_shares_distinct_parties" CHECK ("trainer_id" <> "athlete_id"),
  ADD CONSTRAINT "workout_template_shares_revision_check" CHECK ("revision" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "workout_template_shares_revocation_check" CHECK (
    ("revoked_at" IS NULL AND "revoked_by_id" IS NULL)
    OR ("revoked_at" IS NOT NULL AND "revoked_by_id" IS NOT NULL
        AND "revoked_at" >= "granted_at"
        AND "revoked_by_id" IN ("trainer_id", "athlete_id"))
  );
