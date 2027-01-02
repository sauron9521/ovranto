-- #294/#295: additive, append-only audit of actual membership changes.
-- No backfill, no existing grant/session/receipt changes and no runtime activation.
BEGIN;
CREATE TYPE "AdminMembershipAuditAction" AS ENUM ('GRANT', 'CHANGE_ROLE', 'REVOKE');
CREATE TYPE "AdminMembershipAuditReason" AS ENUM ('SECURITY', 'POLICY', 'USER_REQUEST', 'ERROR_CORRECTION');

CREATE TABLE "admin_membership_audit" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "actor_id" UUID NOT NULL,
  "target_id" UUID NOT NULL,
  "action" "AdminMembershipAuditAction" NOT NULL,
  "from_role" "AdminStaffRole",
  "from_status" "AdminMembershipStatus",
  "to_role" "AdminStaffRole" NOT NULL,
  "to_status" "AdminMembershipStatus" NOT NULL,
  "reason_code" "AdminMembershipAuditReason" NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_membership_audit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "admin_membership_audit_cross_account_check" CHECK ("actor_id" <> "target_id"),
  CONSTRAINT "admin_membership_audit_transition_check" CHECK ((
    ("action" = 'GRANT' AND "to_status" = 'ACTIVE'
      AND (("from_status" IS NULL AND "from_role" IS NULL)
        OR ("from_status" = 'PENDING_REVIEW' AND "from_role" = 'ADMIN')
        OR ("from_status" = 'REVOKED' AND "from_role" IS NOT NULL)))
    OR ("action" = 'CHANGE_ROLE' AND "from_status" = 'ACTIVE' AND "to_status" = 'ACTIVE'
      AND "from_role" IS NOT NULL AND "from_role" <> "to_role")
    OR ("action" = 'REVOKE' AND "from_status" = 'ACTIVE' AND "to_status" = 'REVOKED'
      AND "from_role" IS NOT NULL AND "from_role" = "to_role")
  ) IS TRUE)
);
CREATE INDEX "admin_membership_audit_target_id_occurred_at_id_idx"
  ON "admin_membership_audit" ("target_id", "occurred_at" DESC, "id");
CREATE INDEX "admin_membership_audit_actor_id_occurred_at_id_idx"
  ON "admin_membership_audit" ("actor_id", "occurred_at" DESC, "id");

-- Protect normal row mutations and TRUNCATE, not privileged DDL or backup tampering.
CREATE FUNCTION "reject_admin_membership_audit_mutation"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin membership audit is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER "admin_membership_audit_immutable"
  BEFORE UPDATE OR DELETE ON "admin_membership_audit"
  FOR EACH ROW EXECUTE FUNCTION "reject_admin_membership_audit_mutation"();
CREATE TRIGGER "admin_membership_audit_no_truncate"
  BEFORE TRUNCATE ON "admin_membership_audit"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_admin_membership_audit_mutation"();
COMMIT;
