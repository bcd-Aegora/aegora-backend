import { parseProtocolV2Manifest } from './v2-manifest';

const VALID_ADDR = '0x1111111111111111111111111111111111111111';

function sampleManifest() {
  return {
    schemaVersion: 2,
    chainId: 31337,
    networkName: 'anvil',
    deployer: VALID_ADDR,
    deployedAt: 1700000000,
    contracts: {
      AegoraRegistry: VALID_ADDR,
      AegoraEvidenceRegistry: VALID_ADDR,
      AegoraPaymentManager: VALID_ADDR,
      AegoraSpendVault: VALID_ADDR,
      AegoraEscrowHook: VALID_ADDR,
      Aegora7702Executor: VALID_ADDR,
      AegoraPolicyModule: VALID_ADDR,
      TimelockController: VALID_ADDR,
    },
    roles: {
      AegoraRegistry: {
        DEFAULT_ADMIN_ROLE: VALID_ADDR,
        REGISTRAR_ROLE: VALID_ADDR,
      },
    },
  };
}

describe('parseProtocolV2Manifest', () => {
  it('parses a valid schemaVersion 2 manifest including TimelockController', () => {
    const parsed = parseProtocolV2Manifest(sampleManifest());
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.chainId).toBe(31337);
    expect(parsed.contracts.TimelockController).toBe(VALID_ADDR);
    expect(parsed.roles.AegoraRegistry.REGISTRAR_ROLE).toBe(VALID_ADDR);
  });

  it('rejects non-v2 schemaVersion', () => {
    const bad = { ...sampleManifest(), schemaVersion: 1 };
    expect(() => parseProtocolV2Manifest(bad)).toThrow(/schemaVersion/);
  });

  it('rejects missing required contract addresses', () => {
    const bad = sampleManifest();
    delete (bad.contracts as Record<string, unknown>).AegoraEscrowHook;
    expect(() => parseProtocolV2Manifest(bad)).toThrow(
      /contracts\.AegoraEscrowHook/,
    );
  });

  it('rejects invalid EVM addresses in roles', () => {
    const bad = sampleManifest();
    bad.roles.AegoraRegistry.REGISTRAR_ROLE = 'not-an-address';
    expect(() => parseProtocolV2Manifest(bad)).toThrow(
      /roles\.AegoraRegistry\.REGISTRAR_ROLE/,
    );
  });
});
