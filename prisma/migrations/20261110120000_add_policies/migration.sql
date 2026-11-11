-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('ACTIVE', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "policies" (
    "id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "PolicyStatus" NOT NULL DEFAULT 'ACTIVE',
    "policy_json" JSONB NOT NULL,
    "policy_hash" TEXT NOT NULL,
    "supersedes_policy_id" TEXT,
    "active_from" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_by_subject" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "policies_agent_id_status_idx" ON "policies"("agent_id", "status");

-- CreateIndex
CREATE INDEX "policies_workspace_id_idx" ON "policies"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "policies_agent_id_version_key" ON "policies"("agent_id", "version");

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
