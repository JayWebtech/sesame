import { useState } from "react";
import { ArrowDownLeftIcon, ArrowUpRightIcon, CheckIcon, CopyIcon, HistoryIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { Address, Progress, TxLink, useTask } from "../components/common.js";
import { Keyring } from "../components/Keyring.js";
import { useAccount } from "../lib/account.js";
import { activeSession, owner, sesame, sessionEphemeral, tracked } from "../lib/client.js";
import { deployments } from "../lib/config.js";
import { parseXlm, xlm } from "../lib/hex.js";
import { useWallet } from "../lib/store.js";

export function Home() {
  const w = useWallet();
  const { account, data, error, reload } = useAccount();
  if (!account) return null;
  return (
    <div className="flex flex-col gap-6">
      <Card aria-label="Balance">
        <CardHeader>
          <CardDescription>Balance</CardDescription>
          <CardTitle className="font-mono text-4xl font-normal tracking-tight sm:text-5xl">
            {data ? <>{xlm(data.balance)} <span className="text-2xl text-muted-foreground">XLM</span></> : <Skeleton className="h-12 w-48" />}
          </CardTitle>
          <Address id={account} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <SendDialog onDone={reload} />
            <ReceiveDialog account={account} />
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Keys to this wallet</CardTitle>
          <CardDescription>Any one of these gets you back in. Keys from different companies make the wallet safer.</CardDescription>
        </CardHeader>
        <CardContent>{data ? <Keyring data={data} devicePasskey={!!w.passkey} /> : <Skeleton className="h-20 w-full" />}</CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
        </CardHeader>
        <CardContent>
          {w.activity.length === 0 ? (
            <Empty className="border border-dashed">
              <EmptyHeader>
                <EmptyMedia variant="icon"><HistoryIcon /></EmptyMedia>
                <EmptyTitle>Nothing yet</EmptyTitle>
                <EmptyDescription>Transactions you make on this device show up here.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ItemGroup className="-mx-3">
              {w.activity.slice(0, 8).map((a) => (
                <Item key={a.at} size="sm">
                  <ItemContent>
                    <ItemTitle>{a.label}{!a.ok && <span className="text-destructive">failed</span>}</ItemTitle>
                    <ItemDescription>{new Date(a.at).toLocaleString()}</ItemDescription>
                  </ItemContent>
                  <ItemActions className="flex-col items-end gap-0.5">
                    {a.amount && <span className="font-mono text-sm">{a.amount} XLM</span>}
                    {a.hash && <TxLink hash={a.hash} />}
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ReceiveDialog({ account }: { account: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog onOpenChange={() => setCopied(false)}>
      <DialogTrigger asChild>
        <Button variant="outline" size="lg"><ArrowDownLeftIcon data-icon="inline-start" />Receive</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Receive XLM</DialogTitle>
          <DialogDescription>Send XLM on Stellar testnet to this wallet address.</DialogDescription>
        </DialogHeader>
        <code className="rounded-lg border bg-muted p-3 font-mono text-sm break-all">{account}</code>
        <Button onClick={() => navigator.clipboard.writeText(account).then(() => setCopied(true))}>
          {copied ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
          {copied ? "Copied" : "Copy address"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function SendDialog({ onDone }: { onDone: () => void }) {
  const w = useWallet();
  const task = useTask();
  const session = activeSession();
  const [open, setOpen] = useState(false);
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
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), o || task.reset())}>
      <DialogTrigger asChild>
        <Button size="lg"><ArrowUpRightIcon data-icon="inline-start" />Send</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send XLM</DialogTitle>
          <DialogDescription>
            {w.passkey ? "Payments are confirmed with your passkey." : `This device has no passkey, so payments use your sign-in session: up to ${limit} XLM a day.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={send} className="flex flex-col gap-5">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="send-to">To</FieldLabel>
              <Input id="send-to" value={to} onChange={(e) => setTo(e.target.value)} required autoComplete="off" spellCheck={false} placeholder="G… or C… address" />
            </Field>
            <Field>
              <FieldLabel htmlFor="send-amount">Amount in XLM</FieldLabel>
              <Input id="send-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required placeholder="2.5" className="font-mono" />
            </Field>
            {w.passkey && session && (
              <Field orientation="horizontal">
                <Checkbox id="send-session" checked={useSession} onCheckedChange={(c) => setUseSession(c === true)} />
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor="send-session">Use my sign-in session</FieldLabel>
                  <FieldDescription>No passkey prompt, up to {limit} XLM a day.</FieldDescription>
                </div>
              </Field>
            )}
          </FieldGroup>
          <Button type="submit" size="lg" disabled={task.busy}>Send</Button>
          <Progress steps={task.steps} error={task.error} />
        </form>
      </DialogContent>
    </Dialog>
  );
}
