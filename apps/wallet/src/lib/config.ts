import deploymentsJson from "../../../../deployments/testnet.json";
import { allProviders, DEV_CLIENT_ID, type ProviderConfig } from "@sesame-wallet/providers";
import { TESTNET, type Deployments } from "@sesame-wallet/sdk";

export const deployments = deploymentsJson as Deployments;
const env = import.meta.env as Record<string, string | undefined>;

export const urls = {
  relayer: env.VITE_RELAYER_URL ?? "http://localhost:4400",
  salt: env.VITE_SALT_URL ?? "http://localhost:4100",
  prover: env.VITE_PROVER_URL ?? "http://localhost:4200",
  devOidc: env.VITE_DEV_OIDC_URL ?? "http://localhost:4000",
  watcher: env.VITE_WATCHER_URL ?? "http://localhost:4300",
  dapp: env.VITE_DAPP_URL ?? "http://localhost:3001",
};
export const REPO_URL = "https://github.com/JayWebtech/sesame";
/** TEST ONLY: admin token of the local Dev OIDC provider (key rotation demo). */
export const devOidcAdminToken = env.VITE_DEV_OIDC_ADMIN_TOKEN ?? "dev-admin-token";
export const proverMode = (env.VITE_PROVER_MODE ?? "auto") as "auto" | "browser" | "server";
export const network = { ...TESTNET, rpcUrl: env.VITE_STELLAR_RPC_URL ?? TESTNET.rpcUrl };

export type ProviderState = "ready" | "not-configured" | "not-registered" | "needs-developer-account";

export interface ProviderView {
  config: ProviderConfig;
  clientId?: string;
  issuerHash?: string;
  state: ProviderState;
}

export function providerViews(): ProviderView[] {
  return allProviders(urls.devOidc).map((config) => {
    const clientId = config.isTest ? env[config.clientIdEnv] ?? DEV_CLIENT_ID : env[config.clientIdEnv];
    const onchain = deployments.issuers.find((i) => config.issuers.includes(i.iss));
    const state: ProviderState =
      config.status === "needs-developer-account" && !clientId ? "needs-developer-account" :
      !clientId ? "not-configured" :
      !onchain || !onchain.auds.includes(clientId) ? "not-registered" : "ready";
    return { config, clientId, issuerHash: onchain?.issuerHash, state };
  });
}

/**
 * Providers to offer for sign-in and linking. The Dev Test Issuer is hidden once a
 * real provider is ready, unless VITE_SHOW_TEST_PROVIDER=1; with no real provider
 * (a fresh local demo) it stays, so the demo works without OAuth setup.
 */
export function offeredProviders(): ProviderView[] {
  const all = providerViews();
  const hideTest = env.VITE_SHOW_TEST_PROVIDER !== "1" && all.some((p) => !p.config.isTest && p.state === "ready");
  return all.filter((p) => !(hideTest && p.config.isTest));
}
export const readyProviders = () => offeredProviders().filter((p) => p.state === "ready");
export const testProviderShown = () => offeredProviders().some((p) => p.config.isTest);

export const providerByIssuerHash = (hex: string) => providerViews().find((p) => p.issuerHash === hex);
export const explorerTx = (hash: string) => `${network.explorer}/tx/${hash}`;
export const explorerContract = (id: string) => `${network.explorer}/contract/${id}`;
export const isDemoMode = deployments.accountConfig.recoveryDelaySecs < 3600 || deployments.issuers.some((i) => i.isTest);
