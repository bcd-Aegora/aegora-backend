#!/usr/bin/env node
/**
 * Merge sibling aegora-contracts Hardhat deploy manifest into backend .env.
 *
 * Prerequisites:
 *   1) In aegora-contracts: `npm run node:local` (leave running)
 *   2) In aegora-contracts: `npm run deploy:local`
 *   3) Here: `node scripts/apply-hardhat-env.mjs` then restart the API
 *
 * Default: evidence rpc + simulated payments (no chain payment).
 * Optional: `--payment-manager` (or AEGORA_HARDHAT_PAYMENT_MANAGER=1) pays on
 * the local chain: PAYMENT_MANAGER_MODE=rpc with CHAIN_ADAPTER=ethers. The
 * SpendVault transfers the test token, so each payment request needs
 * `npm run chain:setup` (the smoke script runs it for you).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HDNodeWallet } from 'ethers';

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendRoot = resolve(__dirname, '..');

/** Public Hardhat test account by index — local only, never production. */
const hardhatAccount = (index) =>
  HDNodeWallet.fromPhrase(
    'test test test test test test test test test test test junk',
    '',
    `m/44'/60'/0'/0/${index}`,
  );

const withPaymentManager =
  process.argv.includes('--payment-manager') ||
  (process.env.AEGORA_HARDHAT_PAYMENT_MANAGER ?? '').trim() === '1';

const contractsRoot = resolve(
  process.env.AEGORA_CONTRACTS_DIR?.trim() ||
    join(backendRoot, '..', 'aegora-contracts'),
);
const chainId = process.env.AEGORA_HARDHAT_CHAIN_ID?.trim() || '31337';
const manifestPath = join(
  contractsRoot,
  'deployments',
  `hardhat-${chainId}.json`,
);
const envPath = join(backendRoot, process.env.AEGORA_ENV_FILE?.trim() || '.env');

if (!existsSync(manifestPath)) {
  console.error(`Missing deploy manifest: ${manifestPath}`);
  console.error(
    'Deploy first: in aegora-contracts, run npm run deploy:local',
  );
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const registry = manifest?.contracts?.AegoraRegistry;
const paymentManager = manifest?.contracts?.AegoraPaymentManager;
if (!registry || !paymentManager) {
  console.error('Manifest missing AegoraRegistry / AegoraPaymentManager');
  process.exit(1);
}

// Receipt anchoring needs the account the deployment made registrar. Current
// contracts use #1; manifests without a role list come from older deploys (#0).
const registrarAddress = manifest.roles?.AegoraRegistry?.REGISTRAR_ROLE;
const registrar = registrarAddress
  ? [0, 1]
      .map(hardhatAccount)
      .find(
        (account) =>
          account.address.toLowerCase() === registrarAddress.toLowerCase(),
      )
  : hardhatAccount(0);
if (!registrar) {
  console.error(
    'The registrar in the manifest is not a default Hardhat account; set EVIDENCE_REGISTRAR_PRIVATE_KEY yourself',
  );
  process.exit(1);
}

const updates = {
  BLOCKCHAIN_RPC_URL:
    process.env.BLOCKCHAIN_RPC_URL?.trim() || 'http://127.0.0.1:8545',
  CHAIN_ID: String(manifest.chainId ?? chainId),
  AEGORA_REGISTRY_ADDRESS: registry,
  AEGORA_PAYMENT_MANAGER_ADDRESS: paymentManager,
  EVIDENCE_ANCHOR_MODE: 'rpc',
  EVIDENCE_REGISTRAR_PRIVATE_KEY: registrar.privateKey,
  PAYMENT_ADAPTER: 'stub',
  PAYMENT_MANAGER_MODE: withPaymentManager ? 'rpc' : 'inprocess',
  CHAIN_ADAPTER: withPaymentManager ? 'ethers' : 'disabled',
};

if (withPaymentManager) {
  // The deploy script gives these two accounts the operator and executor roles.
  const operator = hardhatAccount(1);
  const settlement = hardhatAccount(2);
  const holds = (address, contract, role) =>
    manifest.roles?.[contract]?.[role]?.toLowerCase() === address.toLowerCase();
  if (
    updates.CHAIN_ID !== '31337' ||
    !manifest.settlementAsset ||
    !holds(operator.address, 'AegoraPaymentManager', 'AUTHORIZER_ROLE') ||
    !holds(settlement.address, 'AegoraSpendVault', 'EXECUTOR_ROLE')
  ) {
    console.error(
      'On-chain payments need the current contracts deployed to local chain 31337 with the default accounts',
    );
    process.exit(1);
  }
  updates.AEGORA_DEPLOYMENT_MANIFEST_PATH = manifestPath;
  updates.OPERATOR_PRIVATE_KEY = operator.privateKey;
  updates.SETTLEMENT_SIGNER_PRIVATE_KEY = settlement.privateKey;
  // The demo requests name Base Sepolia USDC; locally the test token stands in.
  updates.AEGORA_ASSET_ADDRESS_MAP = JSON.stringify({
    'eip155:84532:USDC': manifest.settlementAsset,
  });
}

let body = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
if (!body.endsWith('\n') && body.length > 0) {
  body += '\n';
}

for (const [key, value] of Object.entries(updates)) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(body)) {
    body = body.replace(re, line);
  } else {
    body += `${line}\n`;
  }
}

writeFileSync(envPath, body);
console.log(`Updated ${envPath} from ${manifestPath}`);
console.log(
  JSON.stringify(
    {
      chainId: updates.CHAIN_ID,
      registry,
      paymentManager,
      evidenceMode: updates.EVIDENCE_ANCHOR_MODE,
      paymentManagerMode: updates.PAYMENT_MANAGER_MODE,
      paymentAdapter: updates.PAYMENT_ADAPTER,
      rpc: updates.BLOCKCHAIN_RPC_URL,
      note: withPaymentManager
        ? 'Restart API; run: npm run demo:smoke:chain (vault payments + evidence on Hardhat, test token)'
        : 'Restart API; run: npm run demo:smoke:chain (evidence on Hardhat, simulated payments). For on-chain payments: npm run demo:env:hardhat:pm',
    },
    null,
    2,
  ),
);
