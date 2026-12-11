CREATE TABLE "approval_signatures" (
    "id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "signer_address" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_signatures_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "approval_signatures_approval_id_signer_address_key"
ON "approval_signatures"("approval_id", "signer_address");

CREATE INDEX "approval_signatures_approval_id_idx"
ON "approval_signatures"("approval_id");

ALTER TABLE "approval_signatures"
ADD CONSTRAINT "approval_signatures_approval_id_fkey"
FOREIGN KEY ("approval_id") REFERENCES "approval_requests"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
