-- Persist the provider trust evidence profile with each policy decision.
ALTER TABLE "policy_decisions" ADD COLUMN "trust_evidence" JSONB;
