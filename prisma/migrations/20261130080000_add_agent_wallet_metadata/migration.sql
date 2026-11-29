-- CreateEnum
CREATE TYPE "WalletCustody" AS ENUM ('TEST_BOUNDED', 'SELF_CUSTODY', 'CUSTODIAL');

-- AlterTable
ALTER TABLE "agents" ADD COLUMN "wallet_address" TEXT;
ALTER TABLE "agents" ADD COLUMN "wallet_provider" TEXT;
ALTER TABLE "agents" ADD COLUMN "wallet_custody" "WalletCustody";
