import { useState } from "react";
import { Address, Progress, TxLink, useTask } from "../components/ui.js";
import { Keyring } from "../components/Keyring.js";
import { useAccount } from "../lib/account.js";
import { activeSession, owner, sesame, sessionEphemeral, tracked } from "../lib/client.js";
import { deployments } from "../lib/config.js";
import { parseXlm, xlm } from "../lib/hex.js";
import { useWallet } from "../lib/store.js";

export function Home() {
  const w = useWallet();
  const { account, data, error, reload } = useAccount();
  const [mode, setMode] = useState<"none" | "send" | "receive">("none");
  if (!account) return null;
  return (
    <div className="stack">
      <section className="panel stack" aria-label="Balance">
        <div className="muted small">Balance</div>
        <div className="balance">{data ? `${xlm(data.balance)} XLM` : "…"}</div>
        <Address id={account} />
        <div className="row">
          <button className="btn" onClick={() => setMode(mode === "send" ? "none" : "send")} aria-expanded={mode === "send"}>Send</button>
          <button className="btn secondary" onClick={() => setMode(mode === "receive" ? "none" : "receive")} aria-expanded={mode === "receive"}>Receive</button>
        </div>
        {mode === "send" && <Send onDone={reload} />}
        {mode === "receive" && (
          <div className="note">
            <p>Send XLM on Stellar testnet to this wallet address:</p>
            <code style={{ overflowWrap: "anywhere" }}>{account}</code>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="panel stack">
        <h3>Keys to this wallet</h3>
        <p className="muted small">Any one of these lets you back in. More keys from different companies means a safer wallet.</p>
        {data && <Keyring data={data} devicePasskey={!!w.passkey} />}
      </section>

      <section className="panel">
        <h3>Recent activity</h3>
        <ul className="list">
          {w.activity.slice(0, 8).map((a) => (
            <li key={a.at}>
              <span className="grow">{a.label}{a.amount ? ` (${a.amount} XLM)` : ""}{!a.ok && <span className="error"> failed</span>}</span>
              {a.hash ? <TxLink hash={a.hash} /> : <span className="small muted">{new Date(a.at).toLocaleTimeString()}</span>}
            </li>
          ))}
          {w.activity.length === 0 && <li className="muted">Nothing yet. Your transactions on this device show up here.</li>}
        </ul>
      </section>
    </div>
  );
}

function Send({ onDone }: { onDone: () => void }) {
  const w = useWallet();
  const task = useTask();
  const session = activeSession();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [useSession, setUseSession] = useState(!w.passkey && !!session);
  const limit = xlm(deployments.accountConfig.sessionSpendLimit);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await task.run([
      {
        label: useSession ? "Sign with your sign-in session" : "Confirm with your passkey",
        run: async () => {
          const value = parseXlm(amount);
          if (useSession) {
            if (!session) throw new Error("No active sign-in session on this device.");
            return tracked("Sent with session", () => sesame.transfer(w.account!, sessionEphemeral(session), session.ruleId, to.trim(), value), amount);
          }
          return tracked("Sent with passkey", async () => sesame.transferWithPasskey(await owner(), to.trim(), value), amount);
        },
      },
    ]);
    if (r) (onDone(), setAmount(""));
  };

  return (
    <form className="stack" onSubmit={send}>
      <label className="field">To (G… or C… address)<input value={to} onChange={(e) => setTo(e.target.value)} required autoComplete="off" spellCheck={false} /></label>
      <label className="field">Amount in XLM<input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required placeholder="2.5" /></label>
      {w.passkey && session && (
        <label className="row small"><input type="checkbox" checked={useSession} onChange={(e) => setUseSession(e.target.checked)} /> Use my sign-in session (no passkey prompt, up to {limit} XLM a day)</label>
      )}
      {!w.passkey && <p className="small muted">This device has no passkey, so payments use your sign-in session: up to {limit} XLM a day.</p>}
      <button className="btn" disabled={task.busy}>Send</button>
      <Progress steps={task.steps} error={task.error} />
    </form>
  );
}
