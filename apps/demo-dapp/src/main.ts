// The whole Sesame integration of a dApp: sign in with a provider, then pay from a session.
import { DEV_CLIENT_ID, devProvider } from "@sesame/providers";
import { Sesame, TESTNET, completeSignIn, signInWithProvider, type Deployments } from "@sesame/sdk";
import deployments from "../../../deployments/testnet.json";

const env = import.meta.env;
const sesame = new Sesame({
  network: TESTNET, deployments: deployments as Deployments,
  relayerUrl: env.VITE_RELAYER_URL ?? "http://localhost:4400",
  saltUrl: env.VITE_SALT_URL ?? "http://localhost:4100",
  proverUrl: env.VITE_PROVER_URL ?? "http://localhost:4200",
});
const CREATOR = env.VITE_CREATOR_ADDRESS ?? deployments.deployer; // demo creator: the deployer's testnet account
const button = document.querySelector<HTMLButtonElement>("#tip")!;
const status = (s: string) => (document.querySelector("#status")!.innerHTML = s);

button.onclick = () =>
  signInWithProvider({ provider: devProvider(env.VITE_DEV_OIDC_URL ?? "http://localhost:4000"), clientId: DEV_CLIENT_ID, validForSecs: 600 });

(async () => {
  try {
    status("Checking your sign-in…");
    button.disabled = true;
    const session = await completeSignIn(sesame); // proof, wallet lookup, session: about 15 s
    if (!session) return status("");
    status("Signed in. Sending 1 XLM…");
    const r = await sesame.transfer(session.account, session.eph, session.ruleId, CREATOR, 1_0000000n);
    status(`Thanks! 1 XLM sent. <a href="${TESTNET.explorer}/tx/${r.hash}" target="_blank" rel="noreferrer">View on Stellar Expert</a>`);
  } catch (e) {
    status(`Couldn't send the tip: ${(e as Error).message}`);
  } finally {
    button.disabled = false;
  }
})();
