-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN "authorization_expires_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "approval_signatures" (
    "id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "approver_address" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "approval_signatures_approval_id_approver_address_key" ON "approval_signatures"("approval_id", "approver_address");

-- CreateIndex
CREATE INDEX "approval_signatures_approval_id_idx" ON "approval_signatures"("approval_id");

-- AddForeignKey
ALTER TABLE "approval_signatures" ADD CONSTRAINT "approval_signatures_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
