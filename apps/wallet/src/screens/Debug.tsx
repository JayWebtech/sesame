import { Fragment, type ReactNode } from "react";
import { PUBLIC_INPUT_NAMES } from "@sesame-wallet/crypto-utils";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TxLink } from "../components/common.js";
import { deployments, explorerContract, proverMode } from "../lib/config.js";
import { short } from "../lib/hex.js";
import { setState, useWallet } from "../lib/store.js";

export function DebugDrawer() {
  const w = useWallet();
  const last = w.proofs[0];
  return (
    <Sheet open onOpenChange={(o) => o || setState({ debug: false })}>
      <SheetContent className="w-full overflow-y-auto overscroll-contain sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Debug</SheetTitle>
          <SheetDescription>What this device proved and sent, and the contracts it talks to.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-6 px-4 pb-6 text-sm">
          <Kv rows={[["Prover mode", proverMode], ["Multithreaded", globalThis.crossOriginIsolated ? `yes (${navigator.hardwareConcurrency} cores)` : "no (page not cross-origin isolated)"]]} />
          <Section title="Proofs">
            <Table head={["Where", "Time", "Size"]} rows={w.proofs.map((p) => [p.via, `${(p.ms / 1000).toFixed(1)} s`, `${p.bytes.toLocaleString()} B`])} />
          </Section>
          {last && (
            <Section title="Last proof's public inputs">
              <Kv rows={PUBLIC_INPUT_NAMES.map((n, i) => [n, <span className="font-mono">{short(last.publicInputs[i] ?? "", 8)}</span>])} />
              <p className="text-muted-foreground">Only hashes: the circuit keeps your email, name and token private.</p>
            </Section>
          )}
          <Section title="Transactions">
            <Table head={["What", "CPU", "Fee (XLM)", "Tx"]} rows={w.activity.filter((a) => a.hash).map((a) => [
              a.label, a.cpuInsns ? `${(a.cpuInsns / 1e6).toFixed(1)}M` : "–", a.resourceFee ? (Number(a.resourceFee) / 1e7).toFixed(4) : "–", <TxLink hash={a.hash!} />,
            ])} />
          </Section>
          <Section title="Contracts">
            <Kv rows={Object.entries(deployments.contracts).map(([k, v]) => [k, <a href={explorerContract(v)} target="_blank" rel="noreferrer" className="font-mono">{short(v, 6)}</a>])} />
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex flex-col gap-2"><h3 className="font-medium">{title}</h3>{children}</section>;
}

function Kv({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      {rows.map(([k, v]) => <Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 truncate">{v}</dd></Fragment>)}
    </dl>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="w-full text-left">
      <thead><tr className="border-b text-muted-foreground">{head.map((h) => <th key={h} className="py-1.5 pr-3 font-normal">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-b last:border-0">{r.map((c, j) => <td key={j} className="py-1.5 pr-3 tabular-nums">{c}</td>)}</tr>)}</tbody>
    </table>
  );
}
