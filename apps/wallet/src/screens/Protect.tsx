import { useState } from "react";
import { correlationWarnings } from "@sesame/sdk";
import { Link, Progress, useTask } from "../components/ui.js";
import { Keyring } from "../components/Keyring.js";
import { useAccount } from "../lib/account.js";
import { owner, sesame, tracked } from "../lib/client.js";
import { setState, useWallet, type PasskeyHome } from "../lib/store.js";

const HOMES: Array<[PasskeyHome, string]> = [
  ["unknown", "I'm not sure"], ["icloud", "iCloud Keychain (Apple)"], ["google", "Google Password Manager"],
  ["microsoft", "Windows Hello / Microsoft"], ["password-manager", "Another password manager"], ["security-key", "A hardware security key"],
];

export function Protect() {
  const w = useWallet();
  const { data, reload } = useAccount();
  if (!data) return <p className="muted">Loading your wallet…</p>;
  const linkedIds = data.linked.map((l) => l.provider?.config.id ?? "unknown");
  const tests = data.linked.filter((l) => l.provider?.config.isTest).map((l) => l.provider!.config.id);
  const warnings = correlationWarnings({ linkedProviders: linkedIds, testProviders: tests, guardians: data.status.guardians.length, passkeyHome: w.passkeyHome });
  const items = [
    { done: data.status.admin_rules.length > 0, label: "Passkey", detail: w.passkey ? "On this device." : "Lives on another device." },
    { done: data.linked.length >= 1, label: "A sign-in provider for recovery", detail: data.linked.length ? `${data.linked.length} linked.` : "None yet.", to: "/providers" },
    { done: data.linked.length >= 2, label: "A second, independent provider", detail: "So one lost account can't lock you out.", to: "/providers" },
    { done: data.status.guardians.length > 0, label: "A guardian", detail: "Someone you trust who can approve or cancel a recovery." },
    { done: w.saltBackedUp, label: "Recovery kit saved", detail: "Lets you recover even if Sesame's salt service disappears." },
  ];
  const score = items.filter((i) => i.done).length;

  return (
    <div className="stack">
      <h2>Protect your wallet</h2>
      <section className="panel stack">
        <div className="row"><strong className="grow">{score} of {items.length} done</strong></div>
        <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={score}><span style={{ width: `${(score / items.length) * 100}%` }} /></div>
        <ul className="list">
          {items.map((i) => (
            <li key={i.label}>
              <span className={`pill ${i.done ? "ok" : ""}`}>{i.done ? "Done" : "To do"}</span>
              <span className="grow"><strong>{i.label}</strong><br /><span className="small muted">{i.detail}</span></span>
              {!i.done && i.to && <Link to={i.to} className="btn secondary">Add</Link>}
            </li>
          ))}
        </ul>
      </section>

      {warnings.map((x) => <p key={x.id} className={`note ${x.severity === "critical" ? "critical" : ""}`} role="status">{x.message}</p>)}
      {warnings.length === 0 && <p className="note ok">Your keys come from independent places. Losing any one of them won't lock you out.</p>}

      <section className="panel stack">
        <Keyring data={data} devicePasskey={!!w.passkey} />
        <label className="field">Where is your passkey saved?
          <select value={w.passkeyHome} onChange={(e) => setState({ passkeyHome: e.target.value as PasskeyHome })}>
            {HOMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <p className="small muted">We use this only on this device, to warn you when your passkey and your recovery depend on the same company.</p>
      </section>

      <Guardians guardians={data.status.guardians} onChange={reload} canSign={!!w.passkey} />
      <RecoveryKit />
    </div>
  );
}

function Guardians({ guardians, onChange, canSign }: { guardians: string[]; onChange: () => void; canSign: boolean }) {
  const [addr, setAddr] = useState("");
  const task = useTask();
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await task.run([{ label: "Confirm with your passkey", run: async () => tracked("Guardian added", async () => sesame.addGuardian(await owner(), addr.trim())) }])) {
      setAddr("");
      onChange();
    }
  };
  const remove = (g: string) => task.run([{ label: "Confirm with your passkey", run: async () => tracked("Guardian removed", async () => sesame.removeGuardian(await owner(), g)) }]).then(onChange);
  return (
    <section className="panel stack">
      <h3>Guardians</h3>
      <p className="muted small">A guardian is another Stellar account, such as a friend's wallet. Guardians can approve your recovery or cancel one they don't recognize. They can never move your funds.</p>
      <ul className="list">
        {guardians.map((g) => (
          <li key={g}><code className="grow" style={{ overflowWrap: "anywhere" }}>{g}</code>{canSign && <button className="linkish" onClick={() => remove(g)}>Remove</button>}</li>
        ))}
      </ul>
      {canSign ? (
        <form className="stack" onSubmit={add}>
          <label className="field">Guardian address<input value={addr} onChange={(e) => setAddr(e.target.value)} required spellCheck={false} placeholder="G… or C…" /></label>
          <button className="btn secondary" disabled={task.busy}>Add guardian</button>
        </form>
      ) : <p className="small muted">Adding guardians needs the passkey, which isn't on this device.</p>}
      <Progress steps={task.steps} error={task.error} />
    </section>
  );
}

function RecoveryKit() {
  const w = useWallet();
  const download = () => {
    const kit = { format: "sesame-recovery-kit-v1", account: w.account, salts: w.saltKit, note: "Keep this private. With it you can rebuild login proofs if the Sesame salt service is gone." };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(kit, null, 2)], { type: "application/json" }));
    a.download = "sesame-recovery-kit.json";
    a.click();
    setState({ saltBackedUp: true, saltKit: [] });
  };
  return (
    <section className="panel stack">
      <h3>Recovery kit</h3>
      <p className="muted small">Your login proofs use a private number (a salt) from Sesame's salt service. Save it once, offline, so recovery still works if that service ever goes away.</p>
      {w.saltKit.length > 0 ? (
        <button className="btn secondary" onClick={download}>Download recovery kit</button>
      ) : (
        <p className="small">{w.saltBackedUp ? "Saved. Link a new provider to add its salt to a new kit." : "Link a provider first; its salt is added to the kit."}</p>
      )}
    </section>
  );
}
