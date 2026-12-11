import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';

type AbiItem = {
  type: string;
  name?: string;
};

describe('vendored Aegora ABIs', () => {
  function readAbi(name: string): AbiItem[] {
    const file = path.join(__dirname, `${name}.abi.json`);
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(parsed)) return parsed as AbiItem[];
    return (parsed as { abi: AbiItem[] }).abi;
  }

  function interfaceFor(name: string): ethers.Interface {
    return new ethers.Interface(readAbi(name) as ethers.InterfaceAbi);
  }

  function expectFunctions(name: string, functions: string[]): void {
    const names = readAbi(name)
      .filter((item) => item.type === 'function')
      .map((item) => item.name);
    for (const functionName of functions) expect(names).toContain(functionName);
  }

  function expectEvents(name: string, events: string[]): void {
    const names = readAbi(name)
      .filter((item) => item.type === 'event')
      .map((item) => item.name);
    for (const eventName of events) expect(names).toContain(eventName);
  }

  it('contains every Registry function and event used by the adapter', () => {
    expectFunctions('AegoraRegistry', [
      'REGISTRAR_ROLE',
      'hasRole',
      'registerAgent',
      'setAgentStatus',
      'setAgentAssetLimits',
      'getAgent',
      'getAgentAssetLimit',
      'registerProvider',
      'setProviderStatus',
      'setProviderPayTo',
      'getProvider',
      'anchorPolicy',
      'getPolicy',
      'revokePolicy',
      'setPolicyExpiry',
      'isPolicyActive',
      'isAssetAllowed',
      'setWorkspaceApprover',
      'setWorkspaceApprovalThreshold',
      'isWorkspaceApprover',
      'getWorkspaceApprovalThreshold',
    ]);
    expectEvents('AegoraRegistry', [
      'AgentRegistered',
      'AgentStatusChanged',
      'AgentAssetLimitsSet',
      'ProviderRegistered',
      'ProviderStatusChanged',
      'PolicyAnchored',
      'PolicyRevoked',
      'PolicyExpiryChanged',
      'WorkspaceApproverSet',
      'WorkspaceApprovalThresholdSet',
    ]);
    expect(
      interfaceFor('AegoraRegistry').getFunction('revokePolicy')?.format(),
    ).toBe('revokePolicy(bytes32)');
    expect(
      interfaceFor('AegoraRegistry').getFunction('setPolicyExpiry')?.format(),
    ).toBe('setPolicyExpiry(bytes32,uint64)');
    expect(
      interfaceFor('AegoraRegistry').getFunction('isPolicyActive')?.format(),
    ).toBe('isPolicyActive(bytes32)');
    expect(
      interfaceFor('AegoraRegistry')
        .getFunction('setAgentAssetLimits')
        ?.format(),
    ).toBe('setAgentAssetLimits(bytes32,address,uint256,uint256)');
  });

  it('contains every PaymentManager function and event used by the adapter', () => {
    expectFunctions('AegoraPaymentManager', [
      'AUTHORIZER_ROLE',
      'SETTLER_ROLE',
      'hasRole',
      'authorize',
      'authorizeWithApprovers',
      'getAuthorization',
      'isReadyForSettlement',
      'hashPaymentApproval',
      'registry',
    ]);
    expectEvents('AegoraPaymentManager', [
      'AuthorizationRecorded',
      'AuthorizationConsumed',
    ]);
    const recorded = interfaceFor('AegoraPaymentManager').getEvent(
      'AuthorizationRecorded',
    );
    expect(recorded?.inputs.map((input) => input.name)).toContain(
      'workspaceId',
    );
    expect(recorded?.inputs.map((input) => input.name)).toContain(
      'requestFingerprint',
    );
    expect(recorded?.inputs.map((input) => input.name)).toContain(
      'approverCount',
    );
  });

  it('contains every Vault function and event used by the adapter', () => {
    expectFunctions('AegoraSpendVault', [
      'EXECUTOR_ROLE',
      'FUND_MANAGER_ROLE',
      'PAUSER_ROLE',
      'hasRole',
      'paymentManager',
      'registry',
      'executePayment',
      'isAgentRevokedLocally',
      'balanceOf',
      'spentToday',
      'dailyLimitOf',
      'deposit',
      'setDailyLimit',
    ]);
    expectEvents('AegoraSpendVault', ['PaymentExecuted']);
  });

  it('keeps keyed receipt anchoring in the standalone EvidenceRegistry', () => {
    expectFunctions('AegoraEvidenceRegistry', [
      'EVIDENCE_ANCHOR_ROLE',
      'anchorReceipt',
      'getReceipt',
    ]);
    expectEvents('AegoraEvidenceRegistry', ['ReceiptAnchored']);
    expect(
      interfaceFor('AegoraEvidenceRegistry')
        .getFunction('anchorReceipt')
        ?.format(),
    ).toBe('anchorReceipt(bytes32,bytes32)');
  });
});
