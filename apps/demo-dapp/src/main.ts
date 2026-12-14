// The whole Sesame integration of a dApp: connect to the user's Sesame wallet, then
// pay from the spend-capped session it opens. No OAuth client of our own.
import { TESTNET, completeConnect, connect, loadSesame } from "@sesame-wallet/sdk";

const env = import.meta.env as Record<string, string | undefined>;
const WALLET = env.VITE_WALLET_URL ?? "http://localhost:3000";
const button = document.querySelector<HTMLButtonElement>("#connect")!;
const status = (s: string) => (document.querySelector("#status")!.innerHTML = s);

button.onclick = () => {
  button.disabled = true;
  status("Opening your Sesame wallet…");
  connect({ walletUrl: WALLET, appName: "Tip Ada", validForSecs: 600 });
};

(async () => {
  try {
    const sesame = await loadSesame(WALLET); // network, contracts and relayer from WALLET/sesame.json
    const session = await completeConnect(sesame); // undefined unless the wallet just sent us back
    if (!session) return;
    button.disabled = true;
    status("Connected. Sending 1 XLM…");
    const creator = env.VITE_CREATOR_ADDRESS || sesame.opts.deployments.deployer; // demo creator: the deployer's testnet account
    const r = await sesame.transfer(session.account, session.eph, session.ruleId, creator, 1_0000000n);
    status(`Thanks! 1 XLM sent. <a href="${TESTNET.explorer}/tx/${r.hash}" target="_blank" rel="noreferrer">View on Stellar Expert</a>`);
  } catch (e) {
    status(`Couldn't send the tip: ${(e as Error).message}`);
  } finally {
    button.disabled = false;
  }
})();
