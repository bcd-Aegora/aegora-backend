#!/usr/bin/env node
import { AegoraClient } from '@aegora/agent-sdk';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readConfig } from './config';
import { createServer } from './server';

async function main(): Promise<void> {
  const config = readConfig(process.env);
  const client = new AegoraClient({
    baseUrl: config.apiUrl,
    token: config.apiKey,
    workspaceId: config.workspaceId,
    // Settling on chain waits for a block.
    timeoutMs: 60_000,
  });
  await createServer(config, client).connect(new StdioServerTransport());
}

// stdout carries the protocol, so only stderr is safe for messages.
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
