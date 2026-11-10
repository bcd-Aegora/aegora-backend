-- CreateEnum
CREATE TYPE "Decision" AS ENUM ('ALLOW', 'REVIEW', 'BLOCK');

-- CreateTable
CREATE TABLE "payment_requests" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "amount_base_units" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "category" TEXT,
    "request_fingerprint" TEXT NOT NULL,
    "created_by_subject" TEXT NOT NULL,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_decisions" (
    "id" TEXT NOT NULL,
    "payment_request_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "policy_hash" TEXT NOT NULL,
    "decision" "Decision" NOT NULL,
    "reason_codes" TEXT[],
    "evaluated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_requests_workspace_id_agent_id_idx" ON "payment_requests"("workspace_id", "agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_requests_workspace_id_agent_id_idempotency_key_key" ON "payment_requests"("workspace_id", "agent_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "policy_decisions_payment_request_id_key" ON "policy_decisions"("payment_request_id");

-- CreateIndex
CREATE INDEX "policy_decisions_workspace_id_agent_id_idx" ON "policy_decisions"("workspace_id", "agent_id");

-- CreateIndex
CREATE INDEX "policy_decisions_policy_id_policy_version_idx" ON "policy_decisions"("policy_id", "policy_version");

-- AddForeignKey
ALTER TABLE "policy_decisions" ADD CONSTRAINT "policy_decisions_payment_request_id_fkey" FOREIGN KEY ("payment_request_id") REFERENCES "payment_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
