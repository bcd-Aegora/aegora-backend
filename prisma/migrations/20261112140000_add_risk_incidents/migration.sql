-- CreateEnum
CREATE TYPE "RiskIncidentStatus" AS ENUM ('ACTIVE', 'CLEARED');

-- CreateTable
CREATE TABLE "risk_incidents" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT,
    "status" "RiskIncidentStatus" NOT NULL DEFAULT 'ACTIVE',
    "summary" TEXT NOT NULL,
    "opened_by_subject" TEXT NOT NULL,
    "cleared_by_subject" TEXT,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cleared_at" TIMESTAMP(3),

    CONSTRAINT "risk_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "risk_incidents_workspace_id_status_idx" ON "risk_incidents"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "risk_incidents_workspace_id_agent_id_status_idx" ON "risk_incidents"("workspace_id", "agent_id", "status");
