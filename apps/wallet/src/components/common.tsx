import { useCallback, useEffect, useState, type ReactNode } from "react";
import { explorerContract, explorerTx } from "../lib/config.js";
import { friendlyError } from "../lib/client.js";
import { short } from "../lib/hex.js";
import { navigate } from "../router.js";

export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <a href={to} className={className} onClick={(e) => (e.preventDefault(), navigate(to))}>
      {children}
    </a>
  );
}

export function TestTag() {
  return <span className="test-tag" title="Test provider: its signing key is public">TEST PROVIDER</span>;
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return <a href={explorerTx(hash)} target="_blank" rel="noreferrer" className="mono">{label ?? short(hash, 6)}</a>;
}

export function Address({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="row small">
      <code title={id}>{short(id, 8)}</code>
      <button className="linkish" onClick={() => navigator.clipboard.writeText(id).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
      <a href={explorerContract(id)} target="_blank" rel="noreferrer">View on Stellar Expert</a>
    </span>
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
    <div aria-live="polite">
      <ol className="steps">
        {steps.map((s, i) => <li key={i} className={s.state}>{s.label}</li>)}
      </ol>
      {error && <p className="error" role="alert">{error}</p>}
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
