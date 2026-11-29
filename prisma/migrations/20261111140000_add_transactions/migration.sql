-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('CREATED', 'SUBMITTED', 'SETTLED', 'FAILED', 'UNCERTAIN');

-- CreateTable
CREATE TABLE "transactions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "payment_request_id" TEXT NOT NULL,
    "amount_base_units" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "status" "TransactionStatus" NOT NULL DEFAULT 'CREATED',
    "settlement_reference" TEXT,
    "failure_detail" TEXT,
    "created_by_subject" TEXT NOT NULL,
    "correlation_id" TEXT,
    "submitted_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "transactions_payment_request_id_key" ON "transactions"("payment_request_id");

-- CreateIndex
CREATE INDEX "transactions_workspace_id_status_idx" ON "transactions"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "transactions_workspace_id_agent_id_idx" ON "transactions"("workspace_id", "agent_id");

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_payment_request_id_fkey" FOREIGN KEY ("payment_request_id") REFERENCES "payment_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
