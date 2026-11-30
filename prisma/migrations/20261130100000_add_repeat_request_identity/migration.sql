-- AlterTable
ALTER TABLE "payment_requests" ADD COLUMN "order_id" TEXT;

-- AlterTable
ALTER TABLE "budget_holds" ADD COLUMN "request_fingerprint" TEXT,
ADD COLUMN "provider_id" TEXT,
ADD COLUMN "order_id" TEXT;

-- CreateIndex
CREATE INDEX "payment_requests_workspace_id_agent_id_provider_id_order_id_idx" ON "payment_requests"("workspace_id", "agent_id", "provider_id", "order_id");
