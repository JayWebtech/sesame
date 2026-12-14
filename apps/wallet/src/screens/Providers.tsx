import { Progress, TestTag, useTask } from "../components/ui.js";
import { useAccount } from "../lib/account.js";
import { owner, sesame, startLogin, tracked } from "../lib/client.js";
import { providerViews, type ProviderState } from "../lib/config.js";
import { fromHex } from "../lib/hex.js";
import { useWallet } from "../lib/store.js";

const STATE_TEXT: Record<Exclude<ProviderState, "ready">, string> = {
  "not-configured": "Not configured: this deployment has no client id for it.",
  "not-registered": "Not configured: its issuer isn't registered on-chain for this client id.",
  "needs-developer-account": "Not configured: needs an Apple developer account.",
};

export function Providers() {
  const w = useWallet();
  const { data, reload } = useAccount();
  const task = useTask();
  const unlink = (issuerHash: string, name: string) =>
    task.run([{ label: `Confirm unlinking ${name} with your passkey`, run: async () => tracked(`Unlinked ${name}`, async () => sesame.unlinkIdentity(await owner(), fromHex(issuerHash))) }]).then(reload);

  return (
    <div className="stack">
      <h2>Sign-in providers</h2>
      <p className="muted">Each linked provider can recover this wallet after the waiting period, and open a limited session without your passkey. Your provider never sees your wallet address: the link is a zero-knowledge proof.</p>
      <section className="panel">
        <ul className="list">
          {providerViews().map((p) => {
            const linked = data?.linked.find((l) => l.issuerHash === p.issuerHash);
            return (
              <li key={p.config.id}>
                <span className="grow">
                  <strong>{p.config.displayName}</strong> {p.config.isTest && <TestTag />}
                  <br />
                  <span className="small muted">
                    {linked ? `Linked ${new Date(linked.linkedAt).toLocaleDateString()}. Issuer ${p.config.issuers[0]}` :
                      p.state === "ready" ? "Not linked" : STATE_TEXT[p.state]}
                  </span>
                </span>
                {linked && w.passkey && <button className="btn secondary" disabled={task.busy} onClick={() => unlink(linked.issuerHash, p.config.displayName)}>Unlink</button>}
                {!linked && p.state === "ready" && w.passkey && <button className="btn" onClick={() => startLogin(p.config.id, "link")}>Link</button>}
              </li>
            );
          })}
        </ul>
      </section>
      {!w.passkey && <p className="note">Linking and unlinking need your passkey, which isn't on this device.</p>}
      <Progress steps={task.steps} error={task.error} />
    </div>
  );
}
