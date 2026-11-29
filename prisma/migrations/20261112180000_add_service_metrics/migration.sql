-- CreateTable
CREATE TABLE "service_metrics" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "settled_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "last_outcome_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_metrics_workspace_id_idx" ON "service_metrics"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_metrics_workspace_id_provider_key_key" ON "service_metrics"("workspace_id", "provider_key");
