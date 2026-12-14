import { useState } from "react";
import { Progress, TestTag, useTask } from "../components/ui.js";
import { newPasskey, sesame, startLogin, tracked } from "../lib/client.js";
import { providerViews } from "../lib/config.js";
import { getState, setState } from "../lib/store.js";
import { fromHex } from "../lib/hex.js";
import { navigate } from "../router.js";

export function Welcome() {
  const task = useTask();
  const [picking, setPicking] = useState(false);
  const ready = providerViews().filter((p) => p.state === "ready");

  const create = () =>
    task.run([
      { label: "Create a passkey on this device", run: async () => setState({ passkey: await newPasskey("Sesame wallet") }) },
      {
        label: "Create your wallet on Stellar",
        run: async () => {
          const r = await tracked("Wallet created", () => sesame.createAccount(fromHex(getState().passkey!.publicKey)));
          setState({ account: r.address });
        },
      },
      {
        label: "Add test XLM (testnet faucet)",
        run: async () => {
          await sesame.relayer.faucet(getState().account!).catch(() => undefined); // optional; the demo works without it
        },
      },
      { label: "Done", run: async () => navigate("/protect") },
    ]);

  return (
    <div className="stack">
      <h1>A wallet you open with your face or fingerprint.</h1>
      <p>
        If you lose your phone, the accounts you already use, like Google or Facebook, let you back in after a short
        waiting period. Nobody else holds your keys, including us.
      </p>
      <div className="panel stack">
        <button className="btn block" onClick={create} disabled={task.busy}>Create wallet</button>
        <button className="btn secondary block" onClick={() => setPicking((p) => !p)} aria-expanded={picking}>Sign in with…</button>
        {picking && (
          <ul className="list">
            {ready.map((p) => (
              <li key={p.config.id}>
                <span className="grow">{p.config.displayName} {p.config.isTest && <TestTag />}</span>
                <button className="btn secondary" onClick={() => startLogin(p.config.id, "signin")}>Continue</button>
              </li>
            ))}
            {ready.length === 0 && <li>No sign-in provider is configured for this deployment.</li>}
          </ul>
        )}
        <button className="btn secondary block" onClick={() => navigate("/recovery")}>Recover my account</button>
        <Progress steps={task.steps} error={task.error} />
      </div>
      <p className="small muted">
        Signing in with a provider opens a limited session (up to 100 XLM a day) without your passkey. Moving more, or
        changing security settings, always needs your passkey.
      </p>
    </div>
  );
}
