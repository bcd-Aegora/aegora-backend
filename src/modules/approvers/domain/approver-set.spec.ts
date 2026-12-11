import { getAddress } from 'ethers';
import {
  ApproverSetInvalidError,
  MAX_WORKSPACE_APPROVERS,
  validateApproverSet,
} from './approver-set';

const A = '0x00000000000000000000000000000000000000a1';
const B = '0x00000000000000000000000000000000000000b2';

describe('validateApproverSet', () => {
  it('checksums and sorts approvers so the stored identity is canonical', () => {
    const result = validateApproverSet({
      approvers: [B, A.toUpperCase().replace('0X', '0x')],
      threshold: 2,
    });

    expect(result).toEqual({
      approvers: [getAddress(A), getAddress(B)].sort(),
      threshold: 2,
    });
  });

  it('accepts a threshold equal to the number of approvers', () => {
    expect(validateApproverSet({ approvers: [A], threshold: 1 })).toEqual({
      approvers: [getAddress(A)],
      threshold: 1,
    });
  });

  it('rejects an empty approver set', () => {
    expect(() => validateApproverSet({ approvers: [], threshold: 1 })).toThrow(
      ApproverSetInvalidError,
    );
  });

  it(`rejects more than ${MAX_WORKSPACE_APPROVERS} approvers`, () => {
    const approvers = Array.from({ length: MAX_WORKSPACE_APPROVERS + 1 }, (_, i) =>
      `0x${(i + 1).toString(16).padStart(40, '0')}`,
    );
    expect(() => validateApproverSet({ approvers, threshold: 1 })).toThrow(
      /at most 16/,
    );
  });

  it('rejects a malformed address', () => {
    expect(() =>
      validateApproverSet({ approvers: ['0xnot-an-address'], threshold: 1 }),
    ).toThrow(/invalid approver address/);
  });

  it('rejects the zero address', () => {
    expect(() =>
      validateApproverSet({
        approvers: ['0x0000000000000000000000000000000000000000'],
        threshold: 1,
      }),
    ).toThrow(/zero address/);
  });

  it('rejects duplicates even when the casing differs', () => {
    expect(() =>
      validateApproverSet({
        approvers: [A, A.toUpperCase().replace('0X', '0x')],
        threshold: 1,
      }),
    ).toThrow(/duplicate approver/);
  });

  it.each([0, -1, 2.5, Number.NaN])(
    'rejects threshold %p',
    (threshold) => {
      expect(() =>
        validateApproverSet({ approvers: [A, B], threshold }),
      ).toThrow(/threshold must be an integer from 1 to 2/);
    },
  );

  it('rejects a threshold above the approver count (the quorum could never be met)', () => {
    expect(() =>
      validateApproverSet({ approvers: [A, B], threshold: 3 }),
    ).toThrow(/from 1 to 2/);
  });
});
