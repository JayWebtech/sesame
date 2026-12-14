import { addr } from "@sesame/sdk";
import { duration, Progress, TestTag, useLoad, useNow, useTask } from "../components/ui.js";
import { useAccount } from "../lib/account.js";
import { owner, sesame, startLogin, tracked } from "../lib/client.js";
import { deployments, providerByIssuerHash, providerViews } from "../lib/config.js";
import { toHex, xlm } from "../lib/hex.js";
import { u32 } from "@sesame/sdk";
import { useWallet } from "../lib/store.js";

export function Sessions() {
  const w = useWallet();
  const { account, data, reload } = useAccount();
  const now = useNow();
  const task = useTask();
  const sessions = data?.status.sessions ?? [];
  const spent = useLoad(async () => {
    const out: Record<number, bigint> = {};
    for (const [, s] of sessions) {
      const d = await sesame.chain.read<{ cached_total_spent: bigint }>(deployments.contracts.spendingLimitPolicy, "get_spending_limit_data", [u32(s.rule_id), addr(account!)]).catch(() => undefined);
      if (d) out[s.rule_id] = BigInt(d.cached_total_spent);
    }
    return out;
  }, [data]);
  const revoke = (eph: Uint8Array) =>
    task.run([{ label: "Confirm with your passkey", run: async () => tracked("Session revoked", async () => sesame.revokeSession(await owner(), eph)) }]).then(reload);
  const signIn = providerViews().filter((p) => p.state === "ready");
  const limit = BigInt(deployments.accountConfig.sessionSpendLimit);

  return (
    <div className="stack">
      <h2>Sessions</h2>
      <p className="muted">A session is a short-lived key created when you sign in with a provider. It can only send up to {xlm(limit)} XLM a day and expires on its own.</p>
      <section className="panel">
        <ul className="list">
          {sessions.map(([eph, s]) => {
            const left = Number(s.valid_until) - now / 1000;
            const mine = w.sessions.some((x) => x.ephPub === toHex(new Uint8Array(eph)));
            const p = providerByIssuerHash(toHex(new Uint8Array(s.issuer_hash)));
            const used = spent.data?.[s.rule_id];
            return (
              <li key={toHex(new Uint8Array(eph))}>
                <span className="grow">
                  <strong>{p?.config.displayName ?? "Provider"}</strong> {p?.config.isTest && <TestTag />} {mine && <span className="pill ok">This device</span>}
                  <br />
                  <span className="small muted">
                    {left > 0 ? `Expires in ${duration(left)}` : "Expired"}. Spent {used === undefined ? "…" : xlm(used)} of {xlm(limit)} XLM today.
                  </span>
                </span>
                {w.passkey && <button className="btn secondary" disabled={task.busy} onClick={() => revoke(new Uint8Array(eph))}>Revoke</button>}
              </li>
            );
          })}
          {sessions.length === 0 && <li className="muted">No active sessions.</li>}
        </ul>
      </section>
      <Progress steps={task.steps} error={task.error} />
      <section className="panel stack">
        <h3>Start a session on this device</h3>
        <div className="row">
          {signIn.map((p) => <button key={p.config.id} className="btn secondary" onClick={() => startLogin(p.config.id, "signin")}>Sign in with {p.config.displayName}</button>)}
        </div>
      </section>
    </div>
  );
}
