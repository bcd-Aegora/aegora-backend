import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';

type AbiItem = {
  type: string;
  name?: string;
};

type V2AbiManifest = {
  schemaVersion: number;
  contracts: Record<string, { source: string; abiSha256: string }>;
};

describe('vendored Protocol V2 ABIs', () => {
  function readAbi(name: string): AbiItem[] {
    const file = path.join(__dirname, `${name}.abi.json`);
    return JSON.parse(readFileSync(file, 'utf8')) as AbiItem[];
  }

  function interfaceFor(name: string): ethers.Interface {
    return new ethers.Interface(readAbi(name) as ethers.InterfaceAbi);
  }

  function expectFunctions(name: string, functions: string[]): void {
    const names = readAbi(name)
      .filter((item) => item.type === 'function')
      .map((item) => item.name);
    for (const fn of functions) expect(names).toContain(fn);
  }

  function expectEvents(name: string, events: string[]): void {
    const names = readAbi(name)
      .filter((item) => item.type === 'event')
      .map((item) => item.name);
    for (const ev of events) expect(names).toContain(ev);
  }

  it('matches every SHA-256 digest in manifest.json', () => {
    const manifestPath = path.join(__dirname, 'manifest.json');
    const manifest = JSON.parse(
      readFileSync(manifestPath, 'utf8'),
    ) as V2AbiManifest;

    expect(manifest.schemaVersion).toBe(2);
    const entries = Object.entries(manifest.contracts);
    expect(entries.length).toBe(7);

    for (const [name, entry] of entries) {
      const content = readFileSync(path.join(__dirname, `${name}.abi.json`));
      const digest = createHash('sha256').update(content).digest('hex');
      expect(digest).toBe(entry.abiSha256);
    }
  });

  it('contains Registry V2 multi-asset and workspace-scoped functions', () => {
    expectFunctions('AegoraRegistry', [
      'registerAgent',
      'setAgentAssetLimits',
      'getAgentAssetLimit',
      'registerProvider',
      'getProvider',
      'anchorPolicy',
      'revokePolicy',
      'setWorkspaceApprover',
      'setWorkspaceApprovalThreshold',
      'setAssetAllowed',
      'setHookAllowed',
    ]);
    expect(
      interfaceFor('AegoraRegistry').getFunction('getProvider')?.format(),
    ).toBe('getProvider(bytes32,bytes32)');
  });

  it('contains EvidenceRegistry single receipt and Merkle batch functions', () => {
    expectFunctions('AegoraEvidenceRegistry', [
      'anchorReceipt',
      'anchorReceiptBatch',
      'computeReceiptLeaf',
      'verifyReceiptProof',
      'getReceipt',
      'getBatch',
    ]);
    expectEvents('AegoraEvidenceRegistry', [
      'ReceiptAnchored',
      'ReceiptBatchAnchored',
    ]);
  });

  it('contains PaymentManager V2 EIP-712 and ERC-1271 approval functions', () => {
    expectFunctions('AegoraPaymentManager', [
      'authorize',
      'authorizeWithApprovers',
      'consume',
      'revoke',
      'hashPaymentApproval',
      'isReadyForSettlement',
      'getAuthorization',
    ]);
    expectEvents('AegoraPaymentManager', [
      'AuthorizationRecorded',
      'AuthorizationConsumed',
      'AuthorizationRevoked',
    ]);
  });

  it('contains SpendVault V2 multi-asset, TVL cap, and hook refund functions', () => {
    expectFunctions('AegoraSpendVault', [
      'deposit',
      'withdraw',
      'setDailyLimit',
      'setAssetDepositCap',
      'assetDepositCapOf',
      'totalAccountedOf',
      'executePayment',
      'refundFromHook',
      'hasSettledViaHook',
      'revokeAgent',
    ]);
    expectEvents('AegoraSpendVault', [
      'Deposited',
      'Withdrawn',
      'AssetDepositCapSet',
      'PaymentExecuted',
      'RefundCredited',
    ]);
  });

  it('contains EscrowHook, 7702Executor, and PolicyModule entrypoints', () => {
    expectFunctions('AegoraEscrowHook', [
      'onSettled',
      'submitDeliverable',
      'release',
      'dispute',
      'resolveDispute',
      'refundExpired',
      'DISPUTE_TIMEOUT',
    ]);
    expectFunctions('Aegora7702Executor', [
      'setSessionKey',
      'revokeSessionKey',
      'incrementSessionEpoch',
      'execute',
      'executeBatch',
    ]);
    expectFunctions('AegoraPolicyModule', [
      'onInstall',
      'onUninstall',
      'setDailyLimit',
      'preCheck',
      'postCheck',
      'dailyLimitOf',
      'dailySpentOf',
    ]);
  });
});
