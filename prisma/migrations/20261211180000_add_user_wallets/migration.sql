-- CreateTable
CREATE TABLE "user_wallets" (
    "id" TEXT NOT NULL,
    "user_subject" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_link_challenges" (
    "id" TEXT NOT NULL,
    "user_subject" TEXT NOT NULL,
    "expected_address" TEXT,
    "nonce" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_link_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_wallets_user_subject_key" ON "user_wallets"("user_subject");

-- CreateIndex
CREATE UNIQUE INDEX "user_wallets_address_key" ON "user_wallets"("address");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_link_challenges_nonce_key" ON "wallet_link_challenges"("nonce");

-- CreateIndex
CREATE INDEX "wallet_link_challenges_user_subject_created_at_idx" ON "wallet_link_challenges"("user_subject", "created_at");
