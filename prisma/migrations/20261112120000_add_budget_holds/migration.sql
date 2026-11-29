-- CreateEnum
CREATE TYPE "BudgetHoldStatus" AS ENUM ('OPEN', 'COMMITTED', 'RELEASED');

-- CreateTable
CREATE TABLE "budget_holds" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "payment_request_id" TEXT NOT NULL,
    "amount_base_units" TEXT NOT NULL,
    "day_utc" DATE NOT NULL,
    "status" "BudgetHoldStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_holds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "budget_holds_payment_request_id_key" ON "budget_holds"("payment_request_id");

-- CreateIndex
CREATE INDEX "budget_holds_workspace_id_agent_id_day_utc_status_idx" ON "budget_holds"("workspace_id", "agent_id", "day_utc", "status");

-- CreateIndex
CREATE UNIQUE INDEX "budget_holds_workspace_id_agent_id_idempotency_key_key" ON "budget_holds"("workspace_id", "agent_id", "idempotency_key");
