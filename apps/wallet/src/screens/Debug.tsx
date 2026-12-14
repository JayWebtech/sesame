import { Fragment } from "react";
import { PUBLIC_INPUT_NAMES } from "@sesame/crypto-utils";
import { TxLink } from "../components/ui.js";
import { deployments, explorerContract, proverMode } from "../lib/config.js";
import { short } from "../lib/hex.js";
import { setState, useWallet } from "../lib/store.js";

export function DebugDrawer() {
  const w = useWallet();
  const last = w.proofs[0];
  return (
    <aside className="drawer" aria-label="Debug panel">
      <div className="row"><h3 className="grow">Debug</h3><button className="btn secondary" onClick={() => setState({ debug: false })}>Close</button></div>
      <dl className="kv">
        <dt>Prover mode</dt><dd>{proverMode}</dd>
        <dt>Multithreaded</dt><dd>{globalThis.crossOriginIsolated ? `yes (${navigator.hardwareConcurrency} cores)` : "no (page not cross-origin isolated)"}</dd>
      </dl>
      <h4>Proofs</h4>
      <table>
        <thead><tr><th>Where</th><th>Time</th><th>Size</th></tr></thead>
        <tbody>{w.proofs.map((p) => <tr key={p.at}><td>{p.via}</td><td>{(p.ms / 1000).toFixed(1)} s</td><td>{p.bytes.toLocaleString()} B</td></tr>)}</tbody>
      </table>
      {last && (
        <>
          <h4>Last proof's public inputs</h4>
          <dl className="kv">{PUBLIC_INPUT_NAMES.map((n, i) => <Fragment key={n}><dt>{n}</dt><dd className="mono">{short(last.publicInputs[i] ?? "", 8)}</dd></Fragment>)}</dl>
          <p className="small">Only hashes: the circuit keeps your email, name and token private.</p>
        </>
      )}
      <h4>Transactions</h4>
      <table>
        <thead><tr><th>What</th><th>CPU</th><th>Fee (XLM)</th><th>Tx</th></tr></thead>
        <tbody>
          {w.activity.filter((a) => a.hash).map((a) => (
            <tr key={a.at}><td>{a.label}</td><td>{a.cpuInsns ? `${(a.cpuInsns / 1e6).toFixed(1)}M` : "–"}</td><td>{a.resourceFee ? (Number(a.resourceFee) / 1e7).toFixed(4) : "–"}</td><td><TxLink hash={a.hash!} /></td></tr>
          ))}
        </tbody>
      </table>
      <h4>Contracts</h4>
      <dl className="kv">
        {Object.entries(deployments.contracts).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd><a href={explorerContract(v)} target="_blank" rel="noreferrer" className="mono">{short(v, 6)}</a></dd></Fragment>)}
      </dl>
    </aside>
  );
}
