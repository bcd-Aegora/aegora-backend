import { ethers } from 'ethers';
import { ChainConfigError } from '../chain.errors';
import {
  assertPaymentV2Wiring,
  type PaymentV2WiringTarget,
} from './payment-v2.factory';

const MANAGER = '0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f';
const VAULT = '0x00000000000000000000000000000000000000ee';
const REGISTRY = '0x00000000000000000000000000000000000000aa';
const AUTHORIZER = '0x00000000000000000000000000000000000000a1';
const EXECUTOR = '0x00000000000000000000000000000000000000e1';
const AUTH_ROLE = ethers.id('AUTHORIZER_ROLE');
const SETTLER_ROLE = ethers.id('SETTLER_ROLE');
const EXEC_ROLE = ethers.id('EXECUTOR_ROLE');

/** A correctly wired deployment; each test breaks exactly one link. */
function wiredTarget(
  overrides: {
    managerRegistry?: string;
    vaultRegistry?: string;
    vaultManager?: string;
    roles?: Set<string>;
  } = {},
): PaymentV2WiringTarget {
  const roles =
    overrides.roles ??
    new Set([
      `${AUTH_ROLE}:${AUTHORIZER}`,
      `${SETTLER_ROLE}:${VAULT}`,
      `${EXEC_ROLE}:${EXECUTOR}`,
    ]);
  const has = async (role: string, account: string) =>
    roles.has(`${role}:${account}`);
  return {
    manager: {
      registry: async () => overrides.managerRegistry ?? REGISTRY,
      AUTHORIZER_ROLE: async () => AUTH_ROLE,
      SETTLER_ROLE: async () => SETTLER_ROLE,
      hasRole: has,
    },
    vault: {
      registry: async () => overrides.vaultRegistry ?? REGISTRY,
      paymentManager: async () => overrides.vaultManager ?? MANAGER,
      EXECUTOR_ROLE: async () => EXEC_ROLE,
      hasRole: has,
    },
    managerAddress: MANAGER,
    vaultAddress: VAULT,
    registryAddress: REGISTRY,
    authorizerAddress: AUTHORIZER,
    executorAddress: EXECUTOR,
  };
}

describe('assertPaymentV2Wiring', () => {
  it('accepts a deployment wired exactly as the manifest says', async () => {
    await expect(assertPaymentV2Wiring(wiredTarget())).resolves.toBeUndefined();
  });

  it('compares addresses case-insensitively', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          managerRegistry: REGISTRY.toUpperCase().replace('0X', '0x'),
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it('fails when the manager points at a different registry', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          managerRegistry: '0x00000000000000000000000000000000000000bb',
        }),
      ),
    ).rejects.toThrow('AegoraPaymentManager registry does not match');
  });

  it('fails when the vault points at a different registry', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          vaultRegistry: '0x00000000000000000000000000000000000000bb',
        }),
      ),
    ).rejects.toThrow('AegoraSpendVault registry does not match');
  });

  it('fails when the vault routes settlement to a different manager', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          vaultManager: '0x00000000000000000000000000000000000000cc',
        }),
      ),
    ).rejects.toThrow('paymentManager does not match');
  });

  it('fails when the authorizer key lacks AUTHORIZER_ROLE', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          roles: new Set([
            `${SETTLER_ROLE}:${VAULT}`,
            `${EXEC_ROLE}:${EXECUTOR}`,
          ]),
        }),
      ),
    ).rejects.toThrow('does not hold AUTHORIZER_ROLE');
  });

  it('fails when the vault does not hold SETTLER_ROLE, so consume would always revert', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          roles: new Set([
            `${AUTH_ROLE}:${AUTHORIZER}`,
            `${EXEC_ROLE}:${EXECUTOR}`,
          ]),
        }),
      ),
    ).rejects.toThrow('does not hold SETTLER_ROLE');
  });

  it('fails when the settlement signer lacks EXECUTOR_ROLE', async () => {
    await expect(
      assertPaymentV2Wiring(
        wiredTarget({
          roles: new Set([
            `${AUTH_ROLE}:${AUTHORIZER}`,
            `${SETTLER_ROLE}:${VAULT}`,
          ]),
        }),
      ),
    ).rejects.toBeInstanceOf(ChainConfigError);
  });
});
