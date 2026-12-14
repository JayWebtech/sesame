import { useState } from "react";
import { correlationWarnings } from "@sesame-wallet/sdk";
import { CircleCheckIcon, CircleDashedIcon, DownloadIcon, ShieldAlertIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress as Meter } from "@/components/ui/progress";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Link, PageHeader, Progress, useTask } from "../components/common.js";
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
  if (!data) return <div className="flex flex-col gap-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div>;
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
    <div className="flex flex-col gap-6">
      <PageHeader title="Protect your wallet" />
      <Card>
        <CardHeader>
          <CardTitle className="font-mono text-2xl font-normal">{score} of {items.length} done</CardTitle>
          <Meter value={(score / items.length) * 100} aria-label="Protection checklist" className="mt-2" />
        </CardHeader>
        <CardContent>
          <ItemGroup className="-mx-3">
            {items.map((i) => (
              <Item key={i.label} size="sm">
                <ItemMedia>{i.done ? <CircleCheckIcon className="size-5 text-success" aria-label="Done" /> : <CircleDashedIcon className="size-5 text-muted-foreground" aria-label="To do" />}</ItemMedia>
                <ItemContent>
                  <ItemTitle className={cn(i.done && "text-muted-foreground")}>{i.label}</ItemTitle>
                  <ItemDescription>{i.detail}</ItemDescription>
                </ItemContent>
                {!i.done && i.to && (
                  <ItemActions><Button variant="outline" size="sm" asChild><Link to={i.to} className="no-underline hover:no-underline">Add</Link></Button></ItemActions>
                )}
              </Item>
            ))}
          </ItemGroup>
        </CardContent>
      </Card>

      {warnings.map((x) => (
        <Alert key={x.id} variant={x.severity === "critical" ? "destructive" : "default"} role="status">
          {x.severity === "critical" ? <ShieldAlertIcon /> : <TriangleAlertIcon className="text-warning" />}
          <AlertDescription className={cn(x.severity !== "critical" && "text-foreground")}>{x.message}</AlertDescription>
        </Alert>
      ))}
      {warnings.length === 0 && (
        <Alert role="status"><ShieldCheckIcon className="text-success" /><AlertDescription className="text-foreground">Your keys come from independent places. Losing any one of them won't lock you out.</AlertDescription></Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Your keys</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <Keyring data={data} devicePasskey={!!w.passkey} />
          <Field>
            <FieldLabel htmlFor="passkey-home">Where is your passkey saved?</FieldLabel>
            <Select value={w.passkeyHome} onValueChange={(v) => setState({ passkeyHome: v as PasskeyHome })}>
              <SelectTrigger id="passkey-home" className="w-full sm:w-80"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>{HOMES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>Used only on this device, to warn you when your passkey and your recovery depend on the same company.</FieldDescription>
          </Field>
        </CardContent>
      </Card>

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
    <Card>
      <CardHeader>
        <CardTitle>Guardians</CardTitle>
        <CardDescription>A guardian is another Stellar account, such as a friend's wallet. Guardians can approve your recovery or cancel one they don't recognize. They can never move your funds.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {guardians.length > 0 && (
          <ItemGroup className="gap-2">
            {guardians.map((g) => (
              <Item key={g} variant="outline" size="sm">
                <ItemContent><code className="font-mono text-sm break-all">{g}</code></ItemContent>
                {canSign && <ItemActions><Button variant="ghost" size="sm" disabled={task.busy} onClick={() => remove(g)}>Remove</Button></ItemActions>}
              </Item>
            ))}
          </ItemGroup>
        )}
        {canSign ? (
          <form onSubmit={add}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="guardian">Guardian address</FieldLabel>
                <div className="flex gap-2">
                  <Input id="guardian" value={addr} onChange={(e) => setAddr(e.target.value)} required spellCheck={false} placeholder="G… or C…" className="font-mono" />
                  <Button type="submit" variant="outline" disabled={task.busy}>Add</Button>
                </div>
              </Field>
            </FieldGroup>
          </form>
        ) : <p className="text-sm text-muted-foreground">Adding guardians needs the passkey, which isn't on this device.</p>}
        <Progress steps={task.steps} error={task.error} />
      </CardContent>
    </Card>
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
    <Card>
      <CardHeader>
        <CardTitle>Recovery kit</CardTitle>
        <CardDescription>Your login proofs use a private number (a salt) from Sesame's salt service. Save it once, offline, so recovery still works if that service ever goes away.</CardDescription>
      </CardHeader>
      <CardContent>
        {w.saltKit.length > 0 ? (
          <Button variant="outline" onClick={download}><DownloadIcon data-icon="inline-start" />Download recovery kit</Button>
        ) : (
          <p className="text-sm text-muted-foreground">{w.saltBackedUp ? "Saved. Link a new provider to add its salt to a new kit." : "Link a provider first; its salt goes into the kit."}</p>
        )}
      </CardContent>
    </Card>
  );
}
