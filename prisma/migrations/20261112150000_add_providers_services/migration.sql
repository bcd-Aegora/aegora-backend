-- CreateEnum
CREATE TYPE "ProviderStatus" AS ENUM ('ACTIVE', 'PAUSED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ServiceStatus" AS ENUM ('ACTIVE', 'PAUSED', 'REVOKED');

-- CreateTable
CREATE TABLE "providers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ProviderStatus" NOT NULL DEFAULT 'ACTIVE',
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "paid_services" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "external_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pay_to" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "category" TEXT,
    "status" "ServiceStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "paid_services_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "providers_workspace_id_status_idx" ON "providers"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "paid_services_workspace_id_external_key_key" ON "paid_services"("workspace_id", "external_key");

-- CreateIndex
CREATE INDEX "paid_services_workspace_id_status_idx" ON "paid_services"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "paid_services_provider_id_idx" ON "paid_services"("provider_id");

-- AddForeignKey
ALTER TABLE "paid_services" ADD CONSTRAINT "paid_services_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
