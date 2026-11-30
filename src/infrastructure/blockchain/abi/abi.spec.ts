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
    return JSON.parse(readFileSync(file, 'utf8')).abi as AbiItem[];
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
      'setAgentHardLimit',
      'getAgent',
      'registerProvider',
      'setProviderStatus',
      'setProviderPayTo',
      'getProvider',
      'anchorPolicy',
      'getPolicy',
      'revokePolicy',
      'setPolicyExpiry',
      'isPolicyActive',
      'anchorEvidence',
      'hasEvidence',
      'anchorReceipt',
      'receiptExists',
      'getReceipt',
    ]);
    expectEvents('AegoraRegistry', [
      'AgentRegistered',
      'AgentStatusUpdated',
      'AgentHardLimitUpdated',
      'ProviderRegistered',
      'ProviderStatusUpdated',
      'PolicyAnchored',
      'PolicyRevoked',
      'PolicyExpirySet',
      'EvidenceAnchored',
      'ReceiptAnchored',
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
      interfaceFor('AegoraRegistry').getFunction('anchorReceipt')?.format(),
    ).toBe('anchorReceipt(bytes32,bytes32)');
    expect(
      interfaceFor('AegoraRegistry').getFunction('receiptExists')?.format(),
    ).toBe('receiptExists(bytes32)');
    expect(
      interfaceFor('AegoraRegistry').getFunction('getReceipt')?.format(),
    ).toBe('getReceipt(bytes32)');
  });

  it('contains every PaymentManager function and event used by the adapter', () => {
    expectFunctions('AegoraPaymentManager', [
      'AUTHORIZER_ROLE',
      'SETTLER_ROLE',
      'hasRole',
      'authorize',
      'getAuthorization',
      'isReadyForSettlement',
      'settlementAsset',
      'registry',
    ]);
    expectEvents('AegoraPaymentManager', [
      'AuthorizationRecorded',
      'AuthorizationConsumed',
    ]);
    const recorded = interfaceFor('AegoraPaymentManager').getEvent(
      'AuthorizationRecorded',
    );
    expect(recorded?.format('sighash')).toBe(
      'AuthorizationRecorded(bytes32,bytes32,address,address,uint256,bytes32,uint64,bytes32,uint64,bytes32,uint256)',
    );
    expect(recorded?.inputs.slice(-2).map((input) => input.name)).toEqual([
      'providerId',
      'chainId',
    ]);
  });

  it('contains every Vault function and event used by the adapter', () => {
    expectFunctions('AegoraSpendVault', [
      'EXECUTOR_ROLE',
      'FUND_MANAGER_ROLE',
      'PAUSER_ROLE',
      'hasRole',
      'paymentManager',
      'registry',
      'settlementAsset',
      'executePayment',
      'isAgentRevoked',
      'balanceOf',
      'spentToday',
    ]);
    expectEvents('AegoraSpendVault', ['PaymentExecuted']);
  });
});
