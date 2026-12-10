import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ChainConfigError } from '../chain.errors';
import { connectProtocolV2 } from './protocol-v2-connection';

const ADDR = '0x1111111111111111111111111111111111111111';
const KEY = `0x${'1'.repeat(64)}`;

function writeManifest(overrides: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'aegora-v2-manifest-'));
  const file = path.join(dir, 'manifest.json');
  writeFileSync(
    file,
    JSON.stringify({
      schemaVersion: 2,
      chainId: 31337,
      networkName: 'anvil',
      deployer: ADDR,
      deployedAt: 1700000000,
      contracts: {
        AegoraRegistry: ADDR,
        AegoraEvidenceRegistry: ADDR,
        AegoraPaymentManager: ADDR,
        AegoraSpendVault: ADDR,
        AegoraEscrowHook: ADDR,
        Aegora7702Executor: ADDR,
        AegoraPolicyModule: ADDR,
      },
      roles: {},
      ...overrides,
    }),
  );
  return file;
}

const base = {
  rpcUrl: 'http://127.0.0.1:1',
  expectedChainId: 31337,
  signerPrivateKey: KEY,
  fromBlock: 0,
};

describe('connectProtocolV2', () => {
  it('rejects a manifest whose chainId differs from CHAIN_ID before any RPC call', async () => {
    await expect(
      connectProtocolV2({
        ...base,
        manifestPath: writeManifest({ chainId: 84532 }),
      }),
    ).rejects.toThrow(/does not match CHAIN_ID/);
  });

  it('rejects a non-v2 manifest with a clear error', async () => {
    await expect(
      connectProtocolV2({
        ...base,
        manifestPath: writeManifest({ schemaVersion: 1 }),
      }),
    ).rejects.toThrow(/Protocol V2 manifest is invalid/);
  });

  it('rejects an invalid signer key without leaking the key', async () => {
    const error = await connectProtocolV2({
      ...base,
      signerPrivateKey: 'not-a-key',
      manifestPath: writeManifest(),
    }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ChainConfigError);
    expect((error as Error).message).toBe('Signer private key is invalid');
  });

  it('rejects a non-integer CHAIN_ID', async () => {
    await expect(
      connectProtocolV2({
        ...base,
        expectedChainId: 0,
        manifestPath: writeManifest(),
      }),
    ).rejects.toThrow(/CHAIN_ID must be a positive integer/);
  });
});
