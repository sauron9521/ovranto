-- CreateTable
CREATE TABLE "workout_template_applications" (
    "workout_id" TEXT NOT NULL,
    "share_id" TEXT NOT NULL,
    "applied_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workout_template_applications_pkey" PRIMARY KEY ("workout_id")
);

-- CreateIndex
CREATE INDEX "workout_template_applications_share_id_applied_at_workout_i_idx" ON "workout_template_applications"("share_id", "applied_at", "workout_id");

-- AddForeignKey
ALTER TABLE "workout_template_applications" ADD CONSTRAINT "workout_template_applications_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "workout_template_shares"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
