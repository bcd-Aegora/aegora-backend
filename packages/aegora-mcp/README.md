# `@aegora/mcp`

An [MCP](https://modelcontextprotocol.io) server that lets an AI agent pay **only as your Aegora policy allows**. Testnet only.

| Tool | What it does |
| --- | --- |
| `request_payment` | Runs the policy check. `ALLOW` pays, `REVIEW` waits for a person, `BLOCK` refuses. |
| `check_approval` | Reads whether a person has approved. |
| `complete_payment` | Pays a request that is allowed or approved. |

The agent, network and asset come from your configuration, not from the model. Aegora enforces every rule on the server.

## Quickstart (about five minutes, local)

1. Start the API (`docker compose up -d`, `npx prisma migrate deploy`, `npm run start:dev` in the backend root).
2. In the console, create an agent, give it a policy, and add a provider.
3. On the Developers page, create an API key bound to that agent with the scopes `preflight:run`, `payments:execute`, `agents:read` and `approvals:read`. Without `agents:read` the policy check is refused.
4. Build the two packages:

   ```bash
   (cd packages/aegora-agent-sdk && npm ci && npm run build)
   (cd packages/aegora-mcp && npm ci && npm run build)
   ```

5. Add the server to your MCP client. For Claude Code:

   ```bash
   claude mcp add aegora \
     -e AEGORA_API_URL=http://localhost:4000 \
     -e AEGORA_API_KEY=agk_live_... \
     -e AEGORA_WORKSPACE_ID=ws_demo \
     -e AEGORA_AGENT_ID=agt_... \
     -- node /absolute/path/to/packages/aegora-mcp/dist/main.js
   ```

6. Ask the agent: "Pay provider `prov_demo` 0.05 USDC for order 1001."

| Variable | Required | Default |
| --- | --- | --- |
| `AEGORA_API_URL` | yes | (https unless localhost) |
| `AEGORA_API_KEY` | yes | |
| `AEGORA_WORKSPACE_ID` | yes | |
| `AEGORA_AGENT_ID` | yes | |
| `AEGORA_NETWORK` | no | `eip155:84532` (Base Sepolia); `eip155:31337` for a local chain |
| `AEGORA_ASSET` | no | `USDC` |

Keep the API key in your MCP client's secret settings, never in a prompt or a committed file.

With the default backend (`PAYMENT_ADAPTER=stub`), `SETTLED` is simulated and no tokens move. See [payment modes](../../README.md#payment-lifecycle).

The production compose file does not publish the API, so an agent outside that private network cannot reach it.

## Logs

Each tool call writes one JSON line to stderr: the tool, how long it took, the outcome and the
payment, approval and transaction IDs. It never includes the API key or what was asked for. Your
MCP client decides where stderr is kept.
