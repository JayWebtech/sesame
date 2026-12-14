// The whole Sesame integration of a dApp: sign in with a provider, then pay from a session.
import { DEV_CLIENT_ID, allProviders, type ProviderConfig } from "@sesame/providers";
import { Sesame, TESTNET, completeSignIn, prepareSignIn, signInWithProvider, type Deployments } from "@sesame/sdk";
import deployments from "../../../deployments/testnet.json";

const env = import.meta.env as Record<string, string | undefined>;
const sesame = new Sesame({
  network: TESTNET, deployments: deployments as Deployments,
  relayerUrl: env.VITE_RELAYER_URL ?? "http://localhost:4400",
  saltUrl: env.VITE_SALT_URL ?? "http://localhost:4100",
  proverUrl: env.VITE_PROVER_URL ?? "http://localhost:4200",
});
const CREATOR = env.VITE_CREATOR_ADDRESS ?? deployments.deployer; // demo creator: the deployer's testnet account
const status = (s: string) => (document.querySelector("#status")!.innerHTML = s);

// Providers with a client id registered on-chain. As in the wallet, the Dev Test Issuer
// is hidden once a real provider is ready, unless VITE_SHOW_TEST_PROVIDER=1.
const ready = allProviders(env.VITE_DEV_OIDC_URL ?? "http://localhost:4000").flatMap((p) => {
  const clientId = p.isTest ? env[p.clientIdEnv] ?? DEV_CLIENT_ID : env[p.clientIdEnv];
  const onchain = deployments.issuers.find((i) => p.issuers.includes(i.iss));
  return clientId && onchain?.auds.includes(clientId) ? [{ p, clientId }] : [];
});
const shown = env.VITE_SHOW_TEST_PROVIDER === "1" || ready.every((r) => r.p.isTest) ? ready : ready.filter((r) => !r.p.isTest);

const GOOGLE_G = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
const buttons = shown.map(({ p, clientId }) => {
  const b = document.createElement("button");
  b.innerHTML = `${p.id === "google" ? GOOGLE_G : ""}<span>Tip with ${label(p)}</span>`;
  b.onclick = async () => {
    buttons.forEach((x) => (x.disabled = true));
    status(`Opening ${p.displayName}…`);
    try {
      await signInWithProvider({ provider: p, clientId, validForSecs: 600 });
    } catch (e) {
      status(`Couldn't start the sign-in: ${(e as Error).message}`);
      buttons.forEach((x) => (x.disabled = false));
    }
  };
  return b;
});
document.querySelector("#providers")!.append(...buttons);
void prepareSignIn().catch(() => undefined); // load the nonce hashing code before the click
if (!buttons.length) status("No sign-in provider is set up on this deployment.");

function label(p: ProviderConfig) {
  return p.isTest ? `${p.displayName} (test)` : p.displayName;
}

(async () => {
  try {
    status("Checking your sign-in…");
    buttons.forEach((b) => (b.disabled = true));
    const session = await completeSignIn(sesame); // proof, wallet lookup, session: about 15 s
    if (!session) return status(buttons.length ? "" : "No sign-in provider is set up on this deployment.");
    status("Signed in. Sending 1 XLM…");
    const r = await sesame.transfer(session.account, session.eph, session.ruleId, CREATOR, 1_0000000n);
    status(`Thanks! 1 XLM sent. <a href="${TESTNET.explorer}/tx/${r.hash}" target="_blank" rel="noreferrer">View on Stellar Expert</a>`);
  } catch (e) {
    status(`Couldn't send the tip: ${(e as Error).message}`);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
})();
