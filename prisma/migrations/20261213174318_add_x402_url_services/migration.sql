-- AlterTable
ALTER TABLE "paid_services" ADD COLUMN     "endpoint_url" TEXT,
ADD COLUMN     "max_price_base_units" TEXT;

-- CreateTable
CREATE TABLE "x402_attempts" (
    "payment_request_id" TEXT NOT NULL,
    "payer_address" TEXT,
    "nonce" TEXT,
    "valid_before" TIMESTAMP(3),
    "http_status" INTEGER,
    "content_type" TEXT,
    "response_body" TEXT,
    "response_hash" TEXT,
    "delivery_error" TEXT,
    "settlement_tx" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "x402_attempts_pkey" PRIMARY KEY ("payment_request_id")
);
