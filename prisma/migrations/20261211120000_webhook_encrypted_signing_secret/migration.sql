-- Webhook signing secrets become recoverable (encrypted at rest) so the
-- dispatcher signs with the same whsec_ value receivers were shown once.

-- AlterTable
ALTER TABLE "workspace_webhooks"
    ADD COLUMN "secret_ciphertext" TEXT,
    ADD COLUMN "secret_iv" TEXT,
    ADD COLUMN "secret_auth_tag" TEXT,
    ADD COLUMN "encryption_key_version" INTEGER;

-- Legacy rows were signed with their secret hash, which no receiver could ever
-- reproduce, so no delivery to them was verifiable. Deactivate them.
UPDATE "workspace_webhooks"
SET "active" = false
WHERE "encryption_key_version" IS NULL;

-- The hash was itself the HMAC key, so anyone who read it could forge signatures.
ALTER TABLE "workspace_webhooks" DROP COLUMN "secret_hash";
