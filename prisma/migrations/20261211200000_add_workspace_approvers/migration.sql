-- AlterEnum
ALTER TYPE "ChainSyncEntityType" ADD VALUE 'WORKSPACE';

-- AlterEnum
ALTER TYPE "ChainSyncOperation" ADD VALUE 'SET_WORKSPACE_APPROVERS';

-- CreateTable
CREATE TABLE "workspace_approvers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_approvers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_approval_settings" (
    "workspace_id" TEXT NOT NULL,
    "threshold" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_approval_settings_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateIndex
CREATE INDEX "workspace_approvers_workspace_id_active_idx" ON "workspace_approvers"("workspace_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_approvers_workspace_id_address_key" ON "workspace_approvers"("workspace_id", "address");
