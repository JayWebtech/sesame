import { CheckIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress as Meter } from "@/components/ui/progress";
import { duration, PageHeader, Progress, ProviderButton, useLoad, useNow, useTask } from "../components/common.js";
import { ProviderLogo } from "../components/ProviderLogo.js";
import { newPasskey, owner, sesame, startLogin, tracked } from "../lib/client.js";
import { deployments, providerByIssuerHash, readyProviders } from "../lib/config.js";
import { toHex } from "../lib/hex.js";
import { getState, setState, useWallet } from "../lib/store.js";

export function Recovery() {
  const w = useWallet();
  const now = useNow();
  const task = useTask();
  const pending = useLoad(() => (w.account ? sesame.pendingRecovery(w.account) : Promise.resolve(undefined)), [w.account]);
  const ready = readyProviders();
  const p = pending.data;
  const delayMin = Math.round(deployments.accountConfig.recoveryDelaySecs / 60);

  const start = (providerId: (typeof ready)[number]["config"]["id"]) =>
    task.run([
      { label: "Create a new passkey on this device", run: async () => setState({ recoveryPasskey: await newPasskey("Sesame wallet (recovered)") }) },
      { label: "Sign in with your provider", run: () => startLogin(providerId, "recover") },
    ]);

  if (!p) {
    return (
      <div className="flex flex-col gap-8">
        <PageHeader title="Recover your wallet">
          Lost your phone? Sign in with a provider you linked. You'll get a new passkey on this device, and the wallet
          switches to it after a {delayMin}-minute wait.
        </PageHeader>
        <Card>
          <CardHeader>
            <CardTitle>Start a recovery</CardTitle>
            <CardDescription>The wait protects you: if someone else starts a recovery, you can cancel it with your passkey, another provider or a guardian.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {ready.map((v) => (
              <ProviderButton key={v.config.id} id={v.config.id} label={`Recover with ${v.config.displayName}`} disabled={task.busy} onClick={() => start(v.config.id)} />
            ))}
            {ready.length === 0 && <p className="text-sm text-muted-foreground">No sign-in provider is set up on this deployment.</p>}
            <Progress steps={task.steps} error={task.error} />
            {pending.error && <Alert variant="destructive"><AlertDescription>{pending.error}</AlertDescription></Alert>}
          </CardContent>
        </Card>
      </div>
    );
  }

  const left = Number(p.executes_at) - now / 1000;
  const total = deployments.accountConfig.recoveryDelaySecs;
  const mineNew = w.recoveryPasskey && toHex(new Uint8Array(p.new_passkey)) === w.recoveryPasskey.publicKey;
  const via = providerByIssuerHash(toHex(new Uint8Array(p.via_issuer)));
  const approvals = p.approvals as Array<[string, unknown]>;

  const finalize = () =>
    task.run([
      { label: "Switch the wallet to the new passkey", run: () => tracked("Recovery finalized", () => sesame.finalizeRecovery(w.account!)) },
      {
        label: "Done",
        run: async () => {
          const s = getState();
          if (mineNew) setState({ passkey: s.recoveryPasskey, recoveryPasskey: undefined });
          pending.reload();
        },
      },
    ]);
  const cancelOwner = () => task.run([{ label: "Confirm with your passkey", run: async () => tracked("Recovery cancelled", async () => sesame.cancelRecoveryAsOwner(await owner())) }]).then(pending.reload);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Recovery in progress" />
      <Card aria-live="polite">
        <CardHeader>
          <CardDescription>{left > 0 ? "Time left" : "The wait is over"}</CardDescription>
          <CardTitle className="font-mono text-5xl font-normal tracking-tight">{left > 0 ? duration(left) : "Ready"}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Meter value={Math.min(100, ((total - Math.max(left, 0)) / total) * 100)} aria-label="Recovery wait" />
          <p className="text-sm text-muted-foreground">
            Started with {via?.config.displayName ?? "a linked provider"}. {mineNew ? "The new passkey is on this device." : "The new passkey is on another device. If you didn't start this, cancel it now."}
          </p>
        </CardContent>
        <CardFooter>
          <Button size="lg" className="w-full" disabled={left > 0 || task.busy} onClick={finalize}>{left > 0 ? "Finish recovery when the timer ends" : "Finish recovery"}</Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Approvals</CardTitle>
          <CardDescription>With {deployments.accountConfig.fastRecoveryApprovals} approvals from different providers or guardians, the recovery finishes right away.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {approvals.length > 0 && (
            <ItemGroup>
              {approvals.map(([kind, v], i) => {
                const prov = kind === "Identity" ? providerByIssuerHash(toHex(new Uint8Array(v as Uint8Array))) : undefined;
                return (
                  <Item key={i} size="sm" className="px-0">
                    <ItemMedia>{kind === "Identity" ? <ProviderLogo id={prov?.config.id} /> : <CheckIcon className="size-5 text-success" />}</ItemMedia>
                    <ItemContent><ItemTitle>{kind === "Identity" ? prov?.config.displayName ?? "Provider" : `Guardian ${String(v).slice(0, 6)}…`}</ItemTitle></ItemContent>
                  </Item>
                );
              })}
            </ItemGroup>
          )}
          {ready.map((v) => (
            <ProviderButton key={v.config.id} id={v.config.id} size="default" label={`Approve with ${v.config.displayName}`} onClick={() => startLogin(v.config.id, "approve", w.account)} />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Didn't start this?</CardTitle>
          <CardDescription>Cancelling with a provider needs a different provider from the one that started the recovery.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {w.passkey && <Button variant="destructive" size="lg" disabled={task.busy} onClick={cancelOwner}>Cancel with my passkey</Button>}
          {ready.map((v) => (
            <ProviderButton key={v.config.id} id={v.config.id} size="default" label={`Cancel with ${v.config.displayName}`} onClick={() => startLogin(v.config.id, "cancel", w.account)} />
          ))}
        </CardContent>
      </Card>
      <Progress steps={task.steps} error={task.error} />
    </div>
  );
}
