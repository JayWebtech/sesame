import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { CheckIcon, CircleIcon, CopyIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import type { ProviderId } from "@sesame-wallet/providers";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { ProviderLogo } from "./ProviderLogo.js";
import { explorerContract, explorerTx } from "../lib/config.js";
import { friendlyError } from "../lib/client.js";
import { short } from "../lib/hex.js";
import { navigate } from "../router.js";

export function Link({ to, ...props }: { to: string } & ComponentProps<"a">) {
  return <a href={to} {...props} onClick={(e) => (e.preventDefault(), navigate(to))} />;
}

export function TestTag() {
  return <Badge variant="outline" className="border-warning/40 text-warning" title="Test provider: its signing key is public">Test provider</Badge>;
}

/** Title block at the top of a screen. */
export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-col gap-2">
      <h1 className="text-3xl font-normal tracking-tight text-balance">{title}</h1>
      {children && <p className="max-w-prose text-pretty text-muted-foreground">{children}</p>}
    </header>
  );
}

/** Full-width provider action with the provider's logo, e.g. "Continue with Google". */
export function ProviderButton({ id, label, onClick, disabled, size = "lg" }: { id: ProviderId; label: string; onClick: () => unknown; disabled?: boolean; size?: "lg" | "default" }) {
  const [opening, setOpening] = useState(false);
  // the click hashes a nonce, then the page leaves for the provider; show that it's working
  const click = () => (setOpening(true), Promise.resolve(onClick()).finally(() => setTimeout(() => setOpening(false), 3000)));
  return (
    <Button variant="outline" size={size} className="w-full justify-start" onClick={click} disabled={disabled || opening} aria-busy={opening}>
      {opening ? <Spinner className="size-5" /> : <ProviderLogo id={id} />}
      <span className="grow text-center">{label}</span>
      <span className="size-5" aria-hidden="true" />
    </Button>
  );
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return <a href={explorerTx(hash)} target="_blank" rel="noreferrer" className="font-mono text-xs">{label ?? short(hash, 6)}</a>;
}

export function Address({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <code className="font-mono text-sm text-muted-foreground" title={id}>{short(id, 8)}</code>
      <Button variant="ghost" size="icon-sm" aria-label={copied ? "Address copied" : "Copy address"} onClick={() => navigator.clipboard.writeText(id).then(() => setCopied(true))}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
      <Button variant="ghost" size="icon-sm" asChild>
        <a href={explorerContract(id)} target="_blank" rel="noreferrer" aria-label="View on Stellar Expert"><ExternalLinkIcon /></a>
      </Button>
    </div>
  );
}

export type StepState = "pending" | "active" | "done" | "failed";
export interface Step { label: string; state: StepState }

/** Runs labelled async steps in order and exposes their progress. */
export function useTask() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(plan: Array<{ label: string; run: (status: (s: string) => void) => Promise<unknown> }>): Promise<T | undefined> => {
    setError(undefined);
    setBusy(true);
    setSteps(plan.map((p) => ({ label: p.label, state: "pending" })));
    let last: unknown;
    for (let i = 0; i < plan.length; i++) {
      const mark = (state: StepState, label?: string) =>
        setSteps((s) => s.map((x, j) => (j === i ? { label: label ?? x.label, state } : x)));
      mark("active");
      try {
        last = await plan[i]!.run((s) => mark("active", s));
        mark("done", plan[i]!.label);
      } catch (e) {
        mark("failed", plan[i]!.label);
        setError(friendlyError(e));
        setBusy(false);
        return undefined;
      }
    }
    setBusy(false);
    return last as T;
  }, []);
  return { steps, error, busy, run, reset: () => (setSteps([]), setError(undefined)) };
}

export function Progress({ steps, error }: { steps: Step[]; error?: string }) {
  if (!steps.length) return null;
  return (
    <div aria-live="polite" className="flex flex-col gap-3">
      <ol className="flex flex-col gap-2 text-sm">
        {steps.map((s, i) => (
          <li key={i} className={cn("flex items-center gap-2.5", s.state === "pending" && "text-muted-foreground", s.state === "failed" && "text-destructive")}>
            <span className="flex size-5 shrink-0 items-center justify-center">
              {s.state === "active" ? <Spinner className="text-link" /> :
                s.state === "done" ? <CheckIcon className="size-4 text-success" /> :
                s.state === "failed" ? <XIcon className="size-4" /> :
                <CircleIcon className="size-2.5" />}
            </span>
            <span>{s.label}</span>
          </li>
        ))}
      </ol>
      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    </div>
  );
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function duration(secs: number): string {
  if (secs <= 0) return "0:00";
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = Math.floor(secs % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Loads async data, with reload. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load().then((d) => live && (setData(d), setError(undefined))).catch((e) => live && setError(friendlyError(e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}
