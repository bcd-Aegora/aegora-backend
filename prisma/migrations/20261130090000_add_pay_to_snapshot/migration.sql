-- AlterTable
ALTER TABLE "payment_requests" ADD COLUMN "pay_to_snapshot" TEXT;

-- CreateIndex
CREATE INDEX "payment_requests_workspace_id_agent_id_provider_id_created_at_idx" ON "payment_requests"("workspace_id", "agent_id", "provider_id", "created_at");
