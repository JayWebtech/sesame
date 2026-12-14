
import { duration, Progress, TestTag, useLoad, useNow, useTask } from "../components/ui.js";
import { newPasskey, owner, sesame, startLogin, tracked } from "../lib/client.js";
import { deployments, providerByIssuerHash, providerViews } from "../lib/config.js";
import { toHex } from "../lib/hex.js";
import { getState, setState, useWallet } from "../lib/store.js";

export function Recovery() {
  const w = useWallet();
  const now = useNow();
  const task = useTask();
  const pending = useLoad(() => (w.account ? sesame.pendingRecovery(w.account) : Promise.resolve(undefined)), [w.account]);
  const ready = providerViews().filter((p) => p.state === "ready");
  const p = pending.data;

  const start = (providerId: (typeof ready)[number]["config"]["id"]) =>
    task.run([
      { label: "Create a new passkey on this device", run: async () => setState({ recoveryPasskey: await newPasskey("Sesame wallet (recovered)") }) },
      { label: "Sign in with your provider", run: () => startLogin(providerId, "recover") },
    ]);

  if (!p) {
    return (
      <div className="stack">
        <h2>Recover your wallet</h2>
        <p>Lost your phone? Sign in with a provider you linked. You'll get a new passkey on this device, and the wallet switches to it after a {Math.round(deployments.accountConfig.recoveryDelaySecs / 60)}-minute waiting period.</p>
        <p className="muted small">The wait protects you: if someone else starts a recovery, you can cancel it with your passkey, another provider, or a guardian.</p>
        <section className="panel">
          <ul className="list">
            {ready.map((v) => (
              <li key={v.config.id}>
                <span className="grow">{v.config.displayName} {v.config.isTest && <TestTag />}</span>
                <button className="btn" disabled={task.busy} onClick={() => start(v.config.id)}>Start recovery</button>
              </li>
            ))}
          </ul>
        </section>
        <Progress steps={task.steps} error={task.error} />
        {pending.error && <p className="error">{pending.error}</p>}
      </div>
    );
  }

  const left = Number(p.executes_at) - now / 1000;
  const total = deployments.accountConfig.recoveryDelaySecs;
  const mineNew = w.recoveryPasskey && toHex(new Uint8Array(p.new_passkey)) === w.recoveryPasskey.publicKey;
  const via = providerByIssuerHash(toHex(new Uint8Array(p.via_issuer)));
  const approvals = p.approvals as Array<[string, unknown]>;

  const finalize = () =>
    task.run([
      { label: "Switch the wallet to the new passkey", run: () => tracked("Recovery finalized", () => sesame.finalizeRecovery(w.account!)) },
      {
        label: "Done",
        run: async () => {
          const s = getState();
          if (mineNew) setState({ passkey: s.recoveryPasskey, recoveryPasskey: undefined });
          pending.reload();
        },
      },
    ]);
  const cancelOwner = () => task.run([{ label: "Confirm with your passkey", run: async () => tracked("Recovery cancelled", async () => sesame.cancelRecoveryAsOwner(await owner())) }]).then(pending.reload);

  return (
    <div className="stack">
      <h2>Recovery in progress</h2>
      <section className="panel stack" aria-live="polite">
        <div className="countdown">{left > 0 ? duration(left) : "Ready"}</div>
        <div className="meter"><span style={{ width: `${Math.min(100, ((total - Math.max(left, 0)) / total) * 100)}%` }} /></div>
        <p className="muted small">
          Started with {via?.config.displayName ?? "a linked provider"}. {mineNew ? "The new passkey is on this device." : "The new passkey is on another device. If you didn't start this, cancel it now."}
        </p>
        <button className="btn block" disabled={left > 0 || task.busy} onClick={finalize}>{left > 0 ? "Finish recovery when the timer ends" : "Finish recovery"}</button>
      </section>

      <section className="panel stack">
        <h3>Approvals</h3>
        <p className="muted small">With {deployments.accountConfig.fastRecoveryApprovals} approvals from different providers or guardians, the recovery finishes right away.</p>
        <ul className="list">
          {approvals.map(([kind, v], i) => (
            <li key={i}>{kind === "Identity" ? providerByIssuerHash(toHex(new Uint8Array(v as Uint8Array)))?.config.displayName ?? "Provider" : `Guardian ${String(v).slice(0, 6)}…`}</li>
          ))}
        </ul>
        <div className="row">
          {ready.map((v) => <button key={v.config.id} className="btn secondary" onClick={() => startLogin(v.config.id, "approve", w.account)}>Approve with {v.config.displayName}</button>)}
        </div>
      </section>

      <section className="panel stack">
        <h3>Didn't start this?</h3>
        {w.passkey && <button className="btn danger" disabled={task.busy} onClick={cancelOwner}>Cancel with my passkey</button>}
        <div className="row">
          {ready.map((v) => <button key={v.config.id} className="btn secondary" onClick={() => startLogin(v.config.id, "cancel", w.account)}>Cancel with {v.config.displayName}</button>)}
        </div>
        <p className="small muted">Cancelling with a provider needs a different provider from the one that started the recovery.</p>
      </section>
      <Progress steps={task.steps} error={task.error} />
    </div>
  );
}

