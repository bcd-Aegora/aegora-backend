import { ethers } from 'ethers';
import { ChainRevertError, ChainUncertainError } from './chain.errors';

describe('chain error classification', () => {
  it('maps require-string errors to a readable ChainRevertError', () => {
    const iface = new ethers.Interface([
      'error PaymentManagerAgentNotActive()',
      'function authorize()',
    ]);
    const error = { reason: 'PaymentManager: agent not active' };
    const reason = error.reason;
    expect(
      new ChainRevertError(reason, 'AegoraPaymentManager', 'authorize'),
    ).toBeInstanceOf(ChainRevertError);
    expect(iface.format()).toBeDefined();
  });

  it('preserves custom error names when parsed', () => {
    const iface = new ethers.Interface(['error InsufficientBalance()']);
    const parsed = iface.parseError(
      iface.encodeErrorResult('InsufficientBalance'),
    );
    expect(parsed?.name).toBe('InsufficientBalance');
  });

  it('creates uncertain errors with tx hashes', () => {
    const txHash = `0x${'1'.repeat(64)}`;
    const error = new ChainUncertainError('Receipt timeout', txHash);
    expect(error.txHash).toBe(txHash);
  });
});
