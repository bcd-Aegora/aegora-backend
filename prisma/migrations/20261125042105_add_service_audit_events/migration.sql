-- CreateEnum
CREATE TYPE "ServiceAuditAction" AS ENUM ('REGISTERED', 'UPDATED', 'PAUSED', 'RESUMED');

-- CreateTable
CREATE TABLE "service_audit_events" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "service_id" TEXT NOT NULL,
    "action" "ServiceAuditAction" NOT NULL,
    "actor_subject" TEXT NOT NULL,
    "changes" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_audit_events_workspace_id_service_id_created_at_idx" ON "service_audit_events"("workspace_id", "service_id", "created_at");

-- AddForeignKey
ALTER TABLE "service_audit_events" ADD CONSTRAINT "service_audit_events_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "paid_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;
