-- CreateTable
CREATE TABLE "template_folders" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "template_folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workout_templates" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "folder_id" TEXT,
    "title" VARCHAR(120) NOT NULL,
    "notes" TEXT,
    "sort_order" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workout_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workout_template_exercises" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "exercise_id" TEXT NOT NULL,
    "exercise_name_snapshot" VARCHAR(120) NOT NULL,
    "exercise_type_snapshot" "ExerciseType" NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workout_template_exercises_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workout_template_sets" (
    "id" TEXT NOT NULL,
    "template_exercise_id" TEXT NOT NULL,
    "set_number" INTEGER NOT NULL,
    "set_type" "WorkoutSetType" NOT NULL DEFAULT 'WORKING',
    "planned_reps" INTEGER,
    "planned_weight_kg" DECIMAL(8,2),
    "planned_duration_seconds" INTEGER,
    "planned_distance_meters" DECIMAL(10,2),
    "rest_seconds" INTEGER,
    "target_rpe" DECIMAL(3,1),
    "target_rir" INTEGER,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workout_template_sets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "template_folders_owner_id_archived_at_sort_order_id_idx" ON "template_folders"("owner_id", "archived_at", "sort_order", "id");

-- CreateIndex
CREATE UNIQUE INDEX "template_folders_id_owner_id_key" ON "template_folders"("id", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "template_folders_active_order_key" ON "template_folders"("owner_id", "sort_order") WHERE (archived_at IS NULL);

-- CreateIndex
CREATE INDEX "workout_templates_owner_id_folder_id_archived_at_sort_order_idx" ON "workout_templates"("owner_id", "folder_id", "archived_at", "sort_order", "id");

-- CreateIndex
CREATE INDEX "workout_templates_folder_id_owner_id_idx" ON "workout_templates"("folder_id", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "workout_templates_active_root_order_key" ON "workout_templates"("owner_id", "sort_order") WHERE (folder_id IS NULL AND archived_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "workout_templates_active_folder_order_key" ON "workout_templates"("owner_id", "folder_id", "sort_order") WHERE (folder_id IS NOT NULL AND archived_at IS NULL);

-- CreateIndex
CREATE INDEX "workout_template_exercises_exercise_id_idx" ON "workout_template_exercises"("exercise_id");

-- CreateIndex
CREATE UNIQUE INDEX "workout_template_exercises_template_id_sort_order_key" ON "workout_template_exercises"("template_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "workout_template_sets_template_exercise_id_set_number_key" ON "workout_template_sets"("template_exercise_id", "set_number");

-- AddForeignKey
ALTER TABLE "template_folders" ADD CONSTRAINT "template_folders_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_templates" ADD CONSTRAINT "workout_templates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_templates" ADD CONSTRAINT "workout_templates_folder_id_owner_id_fkey" FOREIGN KEY ("folder_id", "owner_id") REFERENCES "template_folders"("id", "owner_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_template_exercises" ADD CONSTRAINT "workout_template_exercises_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "workout_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_template_exercises" ADD CONSTRAINT "workout_template_exercises_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_template_sets" ADD CONSTRAINT "workout_template_sets_template_exercise_id_fkey" FOREIGN KEY ("template_exercise_id") REFERENCES "workout_template_exercises"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Manual PostgreSQL checks; Prisma does not represent CHECK constraints.
ALTER TABLE "template_folders"
  ADD CONSTRAINT "template_folders_name_check" CHECK (char_length(btrim("name")) BETWEEN 2 AND 120),
  ADD CONSTRAINT "template_folders_order_check" CHECK ("sort_order" >= 0);
ALTER TABLE "workout_templates"
  ADD CONSTRAINT "workout_templates_title_check" CHECK (char_length(btrim("title")) BETWEEN 2 AND 120),
  ADD CONSTRAINT "workout_templates_order_check" CHECK ("sort_order" >= 0),
  ADD CONSTRAINT "workout_templates_notes_check" CHECK (char_length("notes") <= 5000);
ALTER TABLE "workout_template_exercises"
  ADD CONSTRAINT "workout_template_exercises_order_check" CHECK ("sort_order" >= 0),
  ADD CONSTRAINT "workout_template_exercises_notes_check" CHECK (char_length("notes") <= 5000);
ALTER TABLE "workout_template_sets"
  ADD CONSTRAINT "workout_template_sets_number_check" CHECK ("set_number" >= 1),
  ADD CONSTRAINT "workout_template_sets_targets_check" CHECK (
    "planned_reps" BETWEEN 1 AND 1000 OR "planned_reps" IS NULL
  ),
  ADD CONSTRAINT "workout_template_sets_weight_check" CHECK ("planned_weight_kg" BETWEEN 0 AND 999999.99),
  ADD CONSTRAINT "workout_template_sets_duration_check" CHECK ("planned_duration_seconds" BETWEEN 1 AND 604800),
  ADD CONSTRAINT "workout_template_sets_distance_check" CHECK ("planned_distance_meters" BETWEEN 0 AND 99999999.99),
  ADD CONSTRAINT "workout_template_sets_rest_check" CHECK ("rest_seconds" BETWEEN 0 AND 86400),
  ADD CONSTRAINT "workout_template_sets_rpe_check" CHECK ("target_rpe" BETWEEN 1 AND 10),
  ADD CONSTRAINT "workout_template_sets_rir_check" CHECK ("target_rir" BETWEEN 0 AND 10),
  ADD CONSTRAINT "workout_template_sets_notes_check" CHECK (char_length("notes") <= 5000);
