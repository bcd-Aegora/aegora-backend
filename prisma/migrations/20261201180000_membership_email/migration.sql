-- AlterTable
ALTER TABLE "workspace_memberships" ADD COLUMN "email" TEXT;

-- CreateIndex
CREATE INDEX "workspace_memberships_email_idx" ON "workspace_memberships"("email");

-- Partial unique: one email per workspace when email is set
CREATE UNIQUE INDEX "workspace_memberships_workspace_id_email_key"
  ON "workspace_memberships"("workspace_id", "email")
  WHERE "email" IS NOT NULL;
