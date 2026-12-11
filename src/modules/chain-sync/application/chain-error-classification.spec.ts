import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import { classifyChainError } from './chain-error-classification';

const revert = (reason: string) =>
  new ChainRevertError(reason, 'AegoraRegistry', 'anchorPolicy');

describe('classifyChainError', () => {
  it.each([
    'AgentRevokedTerminal(bytes32)',
    'InvalidPolicyExpiry(uint64)',
    'AssetNotAllowed(address)',
    'AccessControlUnauthorizedAccount(address,bytes32)',
  ])('treats %s as final', (reason) => {
    expect(classifyChainError(revert(reason))).toBe('final');
  });

  it('treats an identity conflict the adapter found as final', () => {
    expect(
      classifyChainError(
        revert('Registry: agent exists with a different identity'),
      ),
    ).toBe('final');
  });

  it('treats a non-increasing policy version as superseded', () => {
    expect(
      classifyChainError(revert('PolicyVersionNotIncreasing(uint64,uint64)')),
    ).toBe('superseded');
  });

  it.each([
    // The registration job may simply not have run yet.
    'UnknownAgent(bytes32)',
    'UnknownProvider(bytes32)',
    // The Registry is paused; writes can resume.
    'EnforcedPause()',
    'Transaction reverted',
  ])('retries %s', (reason) => {
    expect(classifyChainError(revert(reason))).toBe('retry');
  });

  it('retries an uncertain outcome: the next attempt reads the chain first', () => {
    expect(classifyChainError(new ChainUncertainError('Receipt timeout'))).toBe(
      'retry',
    );
  });

  it('retries plain errors such as RPC failures', () => {
    expect(classifyChainError(new Error('ECONNREFUSED'))).toBe('retry');
  });
});
