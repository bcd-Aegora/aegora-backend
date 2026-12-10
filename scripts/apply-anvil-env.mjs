#!/usr/bin/env node
/**
 * Merge sibling aegora-contracts Anvil Protocol V2 manifest (`deployments/anvil-31337.json`)
 * into backend `.env` for local Foundry/Anvil V2 development.
 *
 * Prerequisites:
 *   1) Start Anvil: `anvil --chain-id 31337 --block-time 1`
 *   2) In aegora-contracts: deploy Protocol V2 (`DeployProtocolV2.s.sol`)
 *   3) Here: `npm run demo:env:anvil`
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendRoot = resolve(__dirname, '..');
const contractsRoot = resolve(
  process.env.AEGORA_CONTRACTS_DIR?.trim() ||
    join(backendRoot, '..', 'aegora-contracts'),
);
const chainId = process.env.AEGORA_ANVIL_CHAIN_ID?.trim() || '31337';
const manifestPath = join(
  contractsRoot,
  'deployments',
  `anvil-${chainId}.json`,
);
const envPath = join(backendRoot, process.env.AEGORA_ENV_FILE?.trim() || '.env');

if (!existsSync(manifestPath)) {
  console.error(`Missing Protocol V2 Anvil manifest: ${manifestPath}`);
  console.error(
    'Deploy first in aegora-contracts with forge script script/DeployProtocolV2.s.sol',
  );
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.schemaVersion !== 2) {
  console.error(`Expected schemaVersion 2, got ${manifest.schemaVersion}`);
  process.exit(1);
}

const updates = new Map([
  ['BLOCKCHAIN_RPC_URL', 'http://127.0.0.1:8545'],
  ['CHAIN_ID', String(manifest.chainId)],
  ['AEGORA_V2_MANIFEST_PATH', manifestPath],
  ['AEGORA_V2_DEPLOYMENT_BLOCK', '0'],
  ['PAYMENT_MANAGER_MODE', 'rpc_v2'],
  ['EVIDENCE_ANCHOR_MODE', 'rpc_v2'],
]);

const existing = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
const lines = existing ? existing.split(/\r?\n/) : [];
const seen = new Set();
const next = lines.map((line) => {
  const m = line.match(/^([A-Z0-9_]+)=/);
  if (m && updates.has(m[1])) {
    seen.add(m[1]);
    return `${m[1]}=${updates.get(m[1])}`;
  }
  return line;
});

for (const [k, v] of updates) {
  if (!seen.has(k)) next.push(`${k}=${v}`);
}

writeFileSync(envPath, `${next.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
console.log(
  `Updated ${envPath} with Protocol V2 Anvil manifest (${manifestPath}, chainId=${manifest.chainId})`,
);
