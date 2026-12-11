CREATE TYPE "PolicyReconciliationStatus" AS ENUM (
    'PENDING',
    'SUCCEEDED',
    'FAILED',
    'BLOCKED',
    'UNCERTAIN'
);

CREATE TYPE "PolicyLimitsTransactionStatus" AS ENUM (
    'NOT_STARTED',
    'NOT_REQUIRED',
    'PENDING',
    'CONFIRMED',
    'FAILED',
    'UNCERTAIN'
);

CREATE TYPE "PolicyVerificationStatus" AS ENUM (
    'NOT_RUN',
    'VERIFIED',
    'FAILED'
);

CREATE TABLE "policy_reconciliations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "policy_hash" TEXT NOT NULL,
    "requested_by_subject" TEXT NOT NULL,
    "asset" TEXT,
    "expected_hard_limit_base_units" TEXT NOT NULL,
    "expected_autonomous_limit_base_units" TEXT NOT NULL,
    "chain_id" INTEGER,
    "registry_address" TEXT,
    "anchor_exists" BOOLEAN,
    "anchor_version" TEXT,
    "anchor_policy_hash" TEXT,
    "anchor_revoked" BOOLEAN,
    "current_limits_configured" BOOLEAN,
    "current_hard_limit_base_units" TEXT,
    "current_autonomous_limit_base_units" TEXT,
    "status" "PolicyReconciliationStatus" NOT NULL DEFAULT 'PENDING',
    "limits_tx_hash" TEXT,
    "limits_transaction_status" "PolicyLimitsTransactionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "verification_status" "PolicyVerificationStatus" NOT NULL DEFAULT 'NOT_RUN',
    "verified_at" TIMESTAMP(3),
    "error_details" VARCHAR(2000),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "policy_reconciliations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "policy_reconciliations_workspace_id_agent_id_created_at_idx"
    ON "policy_reconciliations"("workspace_id", "agent_id", "created_at");
