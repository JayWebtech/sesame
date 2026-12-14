import { DEV_ISSUER } from "@sesame/providers";
import { bytes, str } from "@sesame/sdk";
import { duration, Progress, TestTag, TxLink, useLoad, useNow, useTask } from "../components/ui.js";
import { sesame } from "../lib/client.js";
import { deployments, devOidcAdminToken, urls } from "../lib/config.js";
import { fromHex } from "../lib/hex.js";

interface KeyRow { kid: string; status: string; activatesAt: number; votes: number; fingerprint: string }
interface WatcherReport { healthy: boolean; report: Array<{ watcher: string; issuers: Array<{ issuer: string; at: number; actions: Array<{ action: string; kid: string; tx?: string; error?: string }> }> }> }

const admin = (path: string, body?: unknown) =>
  fetch(`${urls.devOidc}${path}`, { method: body === undefined && path === "/admin/keys" ? "GET" : "POST", headers: { "x-admin-token": devOidcAdminToken, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
    .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`); return j; });

export function Rotation() {
  const now = useNow(5000);
  const task = useTask();
  const dev = deployments.issuers.find((i) => i.iss === DEV_ISSUER);
  const registry = useLoad(async (): Promise<KeyRow[]> => {
    if (!dev) return [];
    const h = fromHex(dev.issuerHash);
    const kids = await sesame.chain.read<string[]>(deployments.contracts.jwkRegistry, "get_kids", [bytes(h)]);
    return Promise.all(kids.map(async (kid) => {
      const r = await sesame.chain.read<{ status: unknown; activates_at: bigint; fingerprint: Uint8Array }>(deployments.contracts.jwkRegistry, "get_key", [bytes(h), str(kid)]);
      const votes = await sesame.chain.read<string[]>(deployments.contracts.jwkRegistry, "get_votes", [bytes(h), str(kid), bytes(new Uint8Array(r.fingerprint))]);
      return { kid, status: String(Array.isArray(r.status) ? r.status[0] : r.status), activatesAt: Number(r.activates_at), votes: votes.length, fingerprint: Array.from(new Uint8Array(r.fingerprint).slice(0, 6), (x) => x.toString(16).padStart(2, "0")).join("") };
    }));
  }, [Math.floor(now / 15000)]);
  const oidc = useLoad<{ keys: Array<{ kid: string }>; signingKid: string }>(() => admin("/admin/keys"), [Math.floor(now / 15000)]);
  const watcher = useLoad<WatcherReport>(() => fetch(`${urls.watcher}/health`).then((r) => r.json()), [Math.floor(now / 15000)]);
  const refresh = () => (registry.reload(), oidc.reload(), watcher.reload());
  const newest = oidc.data?.keys.at(-1)?.kid;
  const newestActive = registry.data?.find((k) => k.kid === newest)?.status === "Active" && registry.data.find((k) => k.kid === newest)!.activatesAt * 1000 <= now;

  return (
    <div className="stack">
      <h2>Key rotation demo <TestTag /></h2>
      <p className="muted">Providers change their signing keys every few weeks. Independent watchers copy each new key to Stellar; it becomes usable only after {deployments.threshold} of {deployments.watchers.length} agree and a {Math.round(deployments.activationDelaySecs / 60)}-minute delay passes, so the team can cancel a bad key.</p>

      <section className="panel stack">
        <h3>1. The provider publishes a new key</h3>
        <p className="small muted">Signing with: <code>{oidc.data?.signingKid ?? "…"}</code>. Published: {oidc.data?.keys.map((k) => k.kid).join(", ") ?? (oidc.error ? "Dev OIDC isn't reachable" : "…")}</p>
        <div className="row">
          <button className="btn" disabled={task.busy} onClick={() => task.run([{ label: "Publish a new signing key", run: () => admin("/admin/rotate", {}) }]).then(refresh)}>Publish a new key</button>
          <button className="btn secondary" disabled={task.busy || !newestActive || newest === oidc.data?.signingKid} onClick={() => task.run([{ label: "Sign tokens with the new key", run: () => admin("/admin/sign-with", { kid: newest }) }]).then(refresh)}>Sign with the new key</button>
          <button className="btn secondary" disabled={task.busy || (oidc.data?.keys.length ?? 0) < 2 || oidc.data?.keys[0]?.kid === oidc.data?.signingKid} onClick={() => task.run([{ label: "Remove the oldest key from the JWKS", run: () => admin("/admin/drop-oldest", {}) }]).then(refresh)}>Retire the old key</button>
        </div>
        <Progress steps={task.steps} error={task.error} />
      </section>

      <section className="panel stack">
        <h3>2. Watchers vote</h3>
        {watcher.error && <p className="note">No local watcher is running. Watchers vote with keys registered on-chain, which only the deployment's operator holds; the registry below still updates when hosted watchers see your change.</p>}
        <ul className="list">
          {watcher.data?.report.flatMap((w) => w.issuers.filter((i) => i.issuer.includes("Dev")).flatMap((i) => i.actions.map((a, j) => (
            <li key={`${w.watcher}${i.at}${j}`}>
              <span className="grow small">Watcher <code>{w.watcher.slice(0, 6)}</code> {a.action === "submit_key" ? "voted for" : "reported missing"} <code>{a.kid}</code>{a.error && <span className="error"> failed: {a.error}</span>}</span>
              {a.tx && <TxLink hash={a.tx} />}
            </li>
          ))))}
        </ul>
      </section>

      <section className="panel stack">
        <h3>3. The registry on Stellar</h3>
        <ul className="list">
          {registry.data?.map((k) => {
            const pending = k.status === "Pending" || k.activatesAt * 1000 > now;
            return (
              <li key={k.kid}>
                <span className="grow"><code>{k.kid}</code><br /><span className="small muted">Fingerprint {k.fingerprint}…{pending && k.votes ? `, ${k.votes} vote${k.votes > 1 ? "s" : ""}` : ""}</span></span>
                <span className={`pill ${k.status === "Retired" ? "bad" : pending ? "" : "ok"}`}>
                  {k.status === "Retired" ? "Retired" : pending ? (k.status === "Pending" && k.activatesAt * 1000 > now ? `Active in ${duration(k.activatesAt - now / 1000)}` : "Waiting for votes") : "Active"}
                </span>
              </li>
            );
          })}
        </ul>
        <button className="linkish" onClick={refresh}>Refresh</button>
      </section>
    </div>
  );
}
