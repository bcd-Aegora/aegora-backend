-- CreateEnum
CREATE TYPE "ChainSyncEntityType" AS ENUM ('AGENT');

-- CreateEnum
CREATE TYPE "ChainSyncOperation" AS ENUM ('REGISTER_AGENT', 'SET_AGENT_STATUS');

-- CreateEnum
CREATE TYPE "ChainSyncJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'SUPERSEDED', 'SKIPPED');

-- CreateTable
CREATE TABLE "chain_sync_jobs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "entity_type" "ChainSyncEntityType" NOT NULL,
    "entity_id" TEXT NOT NULL,
    "operation" "ChainSyncOperation" NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "ChainSyncJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "chain_sync_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chain_sync_jobs_status_created_at_idx" ON "chain_sync_jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "chain_sync_jobs_entity_type_entity_id_status_idx" ON "chain_sync_jobs"("entity_type", "entity_id", "status");

-- CreateIndex
CREATE INDEX "chain_sync_jobs_workspace_id_created_at_idx" ON "chain_sync_jobs"("workspace_id", "created_at");
