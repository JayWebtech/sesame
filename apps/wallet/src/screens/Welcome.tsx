import { FingerprintIcon, LifeBuoyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldSeparator } from "@/components/ui/field";
import { Progress, ProviderButton, TestTag, useTask } from "../components/common.js";
import { newPasskey, sesame, startLogin, tracked, unlockWithPasskey } from "../lib/client.js";
import { deployments, readyProviders } from "../lib/config.js";
import { fromHex, short } from "../lib/hex.js";
import { forgetRemembered, getState, setState, useWallet } from "../lib/store.js";
import { navigate } from "../router.js";
import { LandingSections } from "./Landing.js";

export function Welcome() {
  const w = useWallet();
  const task = useTask();
  const ready = readyProviders();
  const cfg = deployments.accountConfig;
  const limit = Number(cfg.sessionSpendLimit) / 1e7; // whole XLM reads better than "100.00" in the stat box

  const create = () =>
    task.run([
      { label: "Create a passkey on this device", run: async () => setState({ passkey: await newPasskey("Sesame wallet"), remembered: undefined }) },
      {
        label: "Create your wallet on Stellar",
        run: async () => {
          const r = await tracked("Wallet created", () => sesame.createAccount(fromHex(getState().passkey!.publicKey)));
          setState({ account: r.address });
        },
      },
      {
        label: "Add test XLM (testnet faucet)",
        run: async () => {
          await sesame.relayer.faucet(getState().account!).catch(() => undefined); // optional; the demo works without it
        },
      },
      { label: "Done", run: async () => navigate("/protect") },
    ]);
  const unlock = () => task.run([{ label: "Unlock with your passkey", run: unlockWithPasskey }]);

  return (
    <div className="flex flex-col gap-24 md:gap-32">
    <div className="grid items-center gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-5">
          <h1 className="text-5xl leading-[1.05] font-light tracking-tight text-balance md:text-6xl">A wallet you open with your face or fingerprint</h1>
          <p className="max-w-xl text-lg text-pretty text-muted-foreground">
            Your passkey syncs through iCloud or Google. If that account ever locks you out, a different account you already use lets you back in after a short wait.
            Nobody else holds your keys, including us.
          </p>
        </div>
        <dl className="grid grid-cols-3 divide-x rounded-lg border">
          {[
            ["~10 s", "Sign-in proof, made on your device"],
            [`${Math.round(cfg.recoveryDelaySecs / 60)} min`, "Recovery wait on this testnet demo"],
            [`${limit} XLM`, "Daily limit without your passkey"],
          ].map(([value, label]) => (
            <div key={label} className="flex flex-col gap-1 p-4">
              <dt className="order-2 text-xs text-pretty text-muted-foreground sm:text-sm">{label}</dt>
              <dd className="order-1 font-mono text-lg sm:text-2xl">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="relative">
        <DotField />
        <div className="relative flex flex-col gap-4">
          {w.remembered && (
            <Card>
              <CardHeader>
                <CardTitle>Welcome back</CardTitle>
                <CardDescription>Wallet <span className="font-mono">{short(w.remembered.account, 6)}</span> is on this device.</CardDescription>
              </CardHeader>
              <CardFooter className="flex-wrap gap-2">
                <Button size="lg" onClick={unlock} disabled={task.busy}><FingerprintIcon data-icon="inline-start" />Unlock with passkey</Button>
                <Button variant="ghost" onClick={forgetRemembered} disabled={task.busy}>Forget this wallet</Button>
              </CardFooter>
            </Card>
          )}
          <Card id="get-started" className="scroll-mt-24">
            <CardHeader>
              <CardTitle>{w.remembered ? "Use another wallet" : "Get started"}</CardTitle>
              <CardDescription>Creating a wallet takes one passkey prompt.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Button size="lg" className="w-full" onClick={create} disabled={task.busy}><FingerprintIcon data-icon="inline-start" />Create wallet</Button>
              <FieldSeparator className="my-2 *:data-[slot=field-separator-content]:bg-card">or sign in with</FieldSeparator>
              {ready.map((p) => (
                <div key={p.config.id} className="flex flex-col gap-1">
                  <ProviderButton id={p.config.id} label={`Continue with ${p.config.displayName}`} onClick={() => startLogin(p.config.id, "signin")} disabled={task.busy} />
                  {p.config.isTest && <span className="self-center"><TestTag /></span>}
                </div>
              ))}
              {ready.length === 0 && <p className="text-sm text-muted-foreground">No sign-in provider is set up on this deployment.</p>}
              <Button variant="ghost" className="mt-1 w-full" onClick={() => navigate("/recovery")} disabled={task.busy}><LifeBuoyIcon data-icon="inline-start" />Recover my wallet</Button>
              <Progress steps={task.steps} error={task.error} />
            </CardContent>
            <CardFooter className="border-t text-sm text-pretty text-muted-foreground">
              Signing in with a provider opens a limited session, up to {limit} XLM a day, without your passkey.
              Larger payments and security changes always need your passkey.
            </CardFooter>
          </Card>
        </div>
      </div>
    </div>
    <LandingSections />
    </div>
  );
}

/** Stellar-style dot matrix behind the sign-in card (decorative). */
function DotField() {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dots = [];
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      const r = rand();
      dots.push(<circle key={`${x}-${y}`} cx={x * 40 + 20} cy={y * 40 + 20} r={r < 0.4 ? 6 : r < 0.75 ? 9 : 12} fill={`var(--dot-${r < 0.4 ? 1 : r < 0.75 ? 2 : 3})`} />);
    }
  }
  return (
    <svg viewBox="0 0 480 480" aria-hidden="true" className="pointer-events-none absolute -inset-16 hidden size-[calc(100%+8rem)] [mask-image:radial-gradient(closest-side,black_70%,transparent)] lg:block" preserveAspectRatio="xMidYMid slice">
      {dots}
    </svg>
  );
}
