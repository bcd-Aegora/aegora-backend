-- Speed fingerprint duplicate checks and velocity windows for risk snapshots.
CREATE INDEX "payment_requests_workspace_id_agent_id_request_fingerprint_idx"
  ON "payment_requests"("workspace_id", "agent_id", "request_fingerprint");

CREATE INDEX "payment_requests_workspace_id_agent_id_created_at_idx"
  ON "payment_requests"("workspace_id", "agent_id", "created_at");

CREATE INDEX "transactions_workspace_id_agent_id_status_completed_at_idx"
  ON "transactions"("workspace_id", "agent_id", "status", "completed_at");
