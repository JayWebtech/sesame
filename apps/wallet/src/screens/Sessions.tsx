import { addr, u32 } from "@sesame-wallet/sdk";
import { ClockIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress as Meter } from "@/components/ui/progress";
import { duration, PageHeader, Progress, ProviderButton, TestTag, useLoad, useNow, useTask } from "../components/common.js";
import { ProviderLogo } from "../components/ProviderLogo.js";
import { useAccount } from "../lib/account.js";
import { owner, sesame, startLogin, tracked } from "../lib/client.js";
import { deployments, providerByIssuerHash, readyProviders } from "../lib/config.js";
import { toHex, xlm } from "../lib/hex.js";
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
  const limit = BigInt(deployments.accountConfig.sessionSpendLimit);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Sessions">
        A session is a short-lived key made when you sign in with a provider. It can send up to {xlm(limit)} XLM a day and
        expires on its own.
      </PageHeader>

      {sessions.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon"><ClockIcon /></EmptyMedia>
            <EmptyTitle>No active sessions</EmptyTitle>
            <EmptyDescription>Sign in with a provider below to start one on this device.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {sessions.map(([eph, s]) => {
            const left = Number(s.valid_until) - now / 1000;
            const mine = w.sessions.some((x) => x.ephPub === toHex(new Uint8Array(eph)));
            const p = providerByIssuerHash(toHex(new Uint8Array(s.issuer_hash)));
            const used = spent.data?.[s.rule_id];
            return (
              <Item key={toHex(new Uint8Array(eph))} variant="outline" className="bg-card">
                <ItemMedia><ProviderLogo id={p?.config.id} className="size-6" /></ItemMedia>
                <ItemContent className="gap-2">
                  <ItemTitle>
                    {p?.config.displayName ?? "Provider"}
                    {p?.config.isTest && <TestTag />}
                    {mine && <Badge variant="secondary">This device</Badge>}
                  </ItemTitle>
                  <ItemDescription>
                    {left > 0 ? <>Expires in <span className="font-mono">{duration(left)}</span></> : "Expired"}.
                    Spent <span className="font-mono">{used === undefined ? "…" : xlm(used)}</span> of {xlm(limit)} XLM today.
                  </ItemDescription>
                  <Meter value={used === undefined ? 0 : Math.min(100, Number((used * 100n) / limit))} aria-label="Spent today" />
                </ItemContent>
                {w.passkey && (
                  <ItemActions>
                    <Button variant="outline" disabled={task.busy} onClick={() => revoke(new Uint8Array(eph))}>Revoke</Button>
                  </ItemActions>
                )}
              </Item>
            );
          })}
        </ItemGroup>
      )}
      <Progress steps={task.steps} error={task.error} />

      <Card>
        <CardHeader>
          <CardTitle>Start a session on this device</CardTitle>
          <CardDescription>Useful on a device without your passkey.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {readyProviders().map((p) => (
            <ProviderButton key={p.config.id} id={p.config.id} label={`Sign in with ${p.config.displayName}`} onClick={() => startLogin(p.config.id, "signin")} />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
