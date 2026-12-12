-- API keys become scoped principals instead of acting with their creator's
-- full role. Keys issued before this change have no scopes, so they must not
-- keep that authority: revoke them. Creators issue new keys with explicit scopes.

-- AlterTable
ALTER TABLE "workspace_api_keys" ADD COLUMN "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Fail closed: a key with no scopes grants nothing, so revoke every such key.
UPDATE "workspace_api_keys"
SET "revoked_at" = CURRENT_TIMESTAMP
WHERE "revoked_at" IS NULL AND cardinality("scopes") = 0;
