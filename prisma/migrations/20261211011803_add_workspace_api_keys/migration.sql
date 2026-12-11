-- CreateTable
CREATE TABLE "workspace_api_keys" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "agent_id" TEXT,
    "name" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "created_by_subject" TEXT NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workspace_api_keys_key_hash_key" ON "workspace_api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "workspace_api_keys_workspace_id_revoked_at_idx" ON "workspace_api_keys"("workspace_id", "revoked_at");

-- RenameIndex
ALTER INDEX "payment_requests_workspace_id_agent_id_provider_id_created_at_i" RENAME TO "payment_requests_workspace_id_agent_id_provider_id_created__idx";
