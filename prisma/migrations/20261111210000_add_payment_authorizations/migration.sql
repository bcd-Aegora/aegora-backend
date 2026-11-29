-- CreateEnum
CREATE TYPE "PaymentAuthorizationStatus" AS ENUM ('AUTHORIZED', 'CONSUMED', 'EXPIRED', 'REVOKED');

-- CreateTable
CREATE TABLE "payment_authorizations" (
    "id" TEXT NOT NULL,
    "payment_request_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "amount_base_units" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "policy_hash" TEXT NOT NULL,
    "approval_id" TEXT,
    "nonce" TEXT NOT NULL,
    "status" "PaymentAuthorizationStatus" NOT NULL DEFAULT 'AUTHORIZED',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumed_at" TIMESTAMP(3),

    CONSTRAINT "payment_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_authorizations_payment_request_id_key" ON "payment_authorizations"("payment_request_id");

-- CreateIndex
CREATE INDEX "payment_authorizations_workspace_id_status_idx" ON "payment_authorizations"("workspace_id", "status");

-- AddForeignKey
ALTER TABLE "payment_authorizations" ADD CONSTRAINT "payment_authorizations_payment_request_id_fkey" FOREIGN KEY ("payment_request_id") REFERENCES "payment_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
