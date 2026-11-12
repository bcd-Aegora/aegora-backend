-- CreateTable
CREATE TABLE "receipts" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "payment_request_id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "receipt_hash" TEXT NOT NULL,
    "request_fingerprint" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "policy_hash" TEXT NOT NULL,
    "decision" "Decision" NOT NULL,
    "reason_codes" TEXT[],
    "approval_id" TEXT,
    "settlement_reference" TEXT,
    "amount_base_units" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "receipts_payment_request_id_key" ON "receipts"("payment_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_transaction_id_key" ON "receipts"("transaction_id");

-- CreateIndex
CREATE INDEX "receipts_workspace_id_created_at_idx" ON "receipts"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "receipts_receipt_hash_idx" ON "receipts"("receipt_hash");

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_request_id_fkey" FOREIGN KEY ("payment_request_id") REFERENCES "payment_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
