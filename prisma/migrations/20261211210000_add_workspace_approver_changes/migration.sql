-- CreateTable
CREATE TABLE "workspace_approver_changes" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "actor_subject" TEXT NOT NULL,
    "approvers" TEXT[],
    "threshold" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_approver_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workspace_approver_changes_workspace_id_created_at_idx" ON "workspace_approver_changes"("workspace_id", "created_at");