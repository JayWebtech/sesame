import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { cn } from "@/lib/utils";
import { PageHeader, Progress, TestTag, useTask } from "../components/common.js";
import { ProviderLogo } from "../components/ProviderLogo.js";
import { useAccount } from "../lib/account.js";
import { owner, sesame, startLogin, tracked } from "../lib/client.js";
import { offeredProviders, providerViews, type ProviderState } from "../lib/config.js";
import { fromHex } from "../lib/hex.js";
import { useWallet } from "../lib/store.js";

const STATE_TEXT: Record<Exclude<ProviderState, "ready">, string> = {
  "not-configured": "Not set up on this demo: it has no client ID for this provider.",
  "not-registered": "Not set up on this demo: its issuer isn't registered on Stellar for this client ID.",
  "needs-developer-account": "Not set up on this demo: it needs an Apple developer account.",
};
const ORDER: Record<ProviderState, number> = { ready: 0, "not-registered": 1, "not-configured": 2, "needs-developer-account": 3 };

export function Providers() {
  const w = useWallet();
  const { data, reload } = useAccount();
  const task = useTask();
  const unlink = (issuerHash: string, name: string) =>
    task.run([{ label: `Confirm unlinking ${name} with your passkey`, run: async () => tracked(`Unlinked ${name}`, async () => sesame.unlinkIdentity(await owner(), fromHex(issuerHash))) }]).then(reload);

  // a linked provider stays listed even when it's no longer offered (the hidden test provider)
  const linkedHashes = new Set(data?.linked.map((l) => l.issuerHash));
  const offered = new Set(offeredProviders().map((p) => p.config.id));
  const views = providerViews()
    .filter((p) => offered.has(p.config.id) || (p.issuerHash && linkedHashes.has(p.issuerHash)))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state]);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Sign-in providers">
        Each linked provider can recover this wallet after the waiting period, and open a limited session without your
        passkey. Your provider never learns your wallet address: the link is a zero-knowledge proof.
      </PageHeader>
      <ItemGroup className="gap-2">
        {views.map((p) => {
          const linked = data?.linked.find((l) => l.issuerHash === p.issuerHash);
          const off = !linked && p.state !== "ready";
          return (
            <Item key={p.config.id} variant="outline" className={cn("bg-card", off && "bg-transparent")}>
              <ItemMedia className={cn(off && "opacity-50 grayscale")}><ProviderLogo id={p.config.id} className="size-6" /></ItemMedia>
              <ItemContent>
                <ItemTitle className={cn(off && "text-muted-foreground")}>
                  {p.config.displayName}
                  {p.config.isTest && <TestTag />}
                  {linked && <Badge variant="secondary" className="text-success">Linked</Badge>}
                </ItemTitle>
                <ItemDescription>
                  {linked ? `Linked on ${new Date(linked.linkedAt).toLocaleDateString()}` : p.state === "ready" ? "Not linked yet" : STATE_TEXT[p.state]}
                </ItemDescription>
              </ItemContent>
              {w.passkey && (linked || p.state === "ready") && (
                <ItemActions>
                  {linked
                    ? <Button variant="outline" disabled={task.busy} onClick={() => unlink(linked.issuerHash, p.config.displayName)}>Unlink</Button>
                    : <Button onClick={() => startLogin(p.config.id, "link")}>Link</Button>}
                </ItemActions>
              )}
            </Item>
          );
        })}
      </ItemGroup>
      {!w.passkey && <Alert><AlertDescription>Linking and unlinking need your passkey, which isn't on this device.</AlertDescription></Alert>}
      <Progress steps={task.steps} error={task.error} />
    </div>
  );
}
