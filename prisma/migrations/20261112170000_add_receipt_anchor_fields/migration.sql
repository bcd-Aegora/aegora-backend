-- CreateEnum
CREATE TYPE "ReceiptAnchorStatus" AS ENUM ('UNANCHORED', 'ANCHORED', 'FAILED');

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN "anchor_status" "ReceiptAnchorStatus" NOT NULL DEFAULT 'UNANCHORED',
ADD COLUMN "anchor_reference" TEXT,
ADD COLUMN "anchor_detail" TEXT,
ADD COLUMN "anchored_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "receipts_workspace_id_anchor_status_idx" ON "receipts"("workspace_id", "anchor_status");
