export const OPS_CHAIN_PROBE = Symbol('OPS_CHAIN_PROBE');

/** A backend wallet with an on-chain role. Only its public address is ever read or returned. */
export type OpsWalletRole =
  'REGISTRAR' | 'PAYMENT_AUTHORIZER' | 'SETTLEMENT_SIGNER' | 'FUND_MANAGER';

export type OpsWalletSnapshot = {
  role: OpsWalletRole;
  address: string;
  /** Native gas balance, in wei (integer string). */
  nativeWei: string;
  /** USDC balance in base units; only read for the Fund Manager. */
  usdcBaseUnits: string | null;
};

export type OpsChainSnapshot =
  | { configured: false }
  | {
      configured: true;
      reachable: false;
      error: string;
    }
  | {
      configured: true;
      reachable: true;
      chainId: number;
      blockNumber: number;
      blockAgeSeconds: number;
      wallets: OpsWalletSnapshot[];
      /** AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS when automatic funding is on, else null. */
      autoFundCapBaseUnits: string | null;
    };

/** Reads the chain head and the backend wallets' balances. */
export interface OpsChainProbe {
  snapshot(): Promise<OpsChainSnapshot>;
}
