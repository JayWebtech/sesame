import { DEV_ISSUER } from "@sesame-wallet/providers";
import { bytes, str } from "@sesame-wallet/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { duration, PageHeader, Progress, TestTag, TxLink, useLoad, useNow, useTask } from "../components/common.js";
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
    <div className="flex flex-col gap-6">
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Key rotation demo <TestTag /></span>}>
        Providers change their signing keys every few weeks. Independent watchers copy each new key to Stellar; it becomes
        usable only after {deployments.threshold} of {deployments.watchers.length} agree and a {Math.round(deployments.activationDelaySecs / 60)}-minute
        delay passes, so the team can cancel a bad key.
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle>1. The provider publishes a new key</CardTitle>
          <CardDescription>
            Signing with <code className="font-mono">{oidc.data?.signingKid ?? "…"}</code>. Published: {oidc.data?.keys.map((k) => k.kid).join(", ") ?? (oidc.error ? "Dev OIDC isn't reachable" : "…")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button disabled={task.busy} onClick={() => task.run([{ label: "Publish a new signing key", run: () => admin("/admin/rotate", {}) }]).then(refresh)}>Publish a new key</Button>
            <Button variant="outline" disabled={task.busy || !newestActive || newest === oidc.data?.signingKid} onClick={() => task.run([{ label: "Sign tokens with the new key", run: () => admin("/admin/sign-with", { kid: newest }) }]).then(refresh)}>Sign with the new key</Button>
            <Button variant="outline" disabled={task.busy || (oidc.data?.keys.length ?? 0) < 2 || oidc.data?.keys[0]?.kid === oidc.data?.signingKid} onClick={() => task.run([{ label: "Remove the oldest key from the JWKS", run: () => admin("/admin/drop-oldest", {}) }]).then(refresh)}>Retire the old key</Button>
          </div>
          <Progress steps={task.steps} error={task.error} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>2. Watchers vote</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          {watcher.error && <Alert><AlertDescription>No local watcher is running. Watchers vote with keys registered on-chain, which only the deployment's operator holds; the registry below still updates when hosted watchers see your change.</AlertDescription></Alert>}
          <ItemGroup className="-mx-3">
            {watcher.data?.report.flatMap((w) => w.issuers.filter((i) => i.issuer.includes("Dev")).flatMap((i) => i.actions.map((a, j) => (
              <Item key={`${w.watcher}${i.at}${j}`} size="sm">
                <ItemContent>
                  <ItemDescription>
                    Watcher <code className="font-mono">{w.watcher.slice(0, 6)}</code> {a.action === "submit_key" ? "voted for" : "reported missing"} <code className="font-mono">{a.kid}</code>
                    {a.error && <span className="text-destructive"> failed: {a.error}</span>}
                  </ItemDescription>
                </ItemContent>
                {a.tx && <ItemActions><TxLink hash={a.tx} /></ItemActions>}
              </Item>
            ))))}
          </ItemGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>3. The registry on Stellar</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ItemGroup className="gap-2">
            {registry.data?.map((k) => {
              const pending = k.status === "Pending" || k.activatesAt * 1000 > now;
              return (
                <Item key={k.kid} variant="outline" size="sm">
                  <ItemContent>
                    <ItemTitle className="font-mono">{k.kid}</ItemTitle>
                    <ItemDescription>Fingerprint <span className="font-mono">{k.fingerprint}…</span>{pending && k.votes ? `, ${k.votes} vote${k.votes > 1 ? "s" : ""}` : ""}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Badge variant={k.status === "Retired" ? "destructive" : "secondary"} className={!pending && k.status !== "Retired" ? "text-success" : undefined}>
                      {k.status === "Retired" ? "Retired" : pending ? (k.status === "Pending" && k.activatesAt * 1000 > now ? `Active in ${duration(k.activatesAt - now / 1000)}` : "Waiting for votes") : "Active"}
                    </Badge>
                  </ItemActions>
                </Item>
              );
            })}
          </ItemGroup>
          <Button variant="ghost" className="self-start" onClick={refresh}>Refresh</Button>
        </CardContent>
      </Card>
    </div>
  );
}
