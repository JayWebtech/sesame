import { Networks } from "@stellar/stellar-sdk";

export interface Network {
  name: "testnet" | "local";
  rpcUrl: string;
  passphrase: string;
  friendbotUrl?: string;
  explorer: string;
}

export const TESTNET: Network = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: Networks.TESTNET,
  friendbotUrl: "https://friendbot.stellar.org",
  explorer: "https://stellar.expert/explorer/testnet",
};

/** Shape of `deployments/testnet.json`, written by `scripts/deploy-testnet.ts`. */
export interface Deployments {
  network: Network["name"];
  deployedAt: string;
  deployer: string;
  contracts: {
    jwkRegistry: string;
    zkVerifier: string;
    factory: string;
    webauthnVerifier: string;
    ed25519Verifier: string;
    spendingLimitPolicy: string;
    /** Token sessions may spend (native XLM SAC on testnet). */
    sessionToken: string;
  };
  accountWasmHash: string;
  watchers: string[];
  threshold: number;
  activationDelaySecs: number;
  gracePeriodSecs: number;
  accountConfig: {
    maxSessionSecs: number;
    recoveryDelaySecs: number;
    sessionSpendLimit: string;
    sessionPeriodLedgers: number;
    fastRecoveryApprovals: number;
  };
  issuers: Array<{ provider: string; name: string; iss: string; issuerHash: string; isTest: boolean; auds: string[] }>;
  /** Funded account used as the read-only simulation source. */
  readSource: string;
}
