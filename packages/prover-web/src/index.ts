/**
 * Browser prover. `auto` proves locally (the ID token and salt never leave the
 * device) and falls back to the prover server if local proving fails or is too
 * slow; `server` is the fast path; `browser` never sends inputs anywhere.
 *
 * bb.js already proves in its own Web Worker, so this runs it from the page:
 * wrapping it in another worker would make every bb.js worker a nested one.
 */
import { UltraHonkBackend } from "@aztec/bb.js";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";

export type ProverMode = "auto" | "browser" | "server";

export interface ProveResult {
  proof: Uint8Array;
  publicInputs: Uint8Array;
  via: "browser" | "server";
  ms: number;
}

export interface BrowserProverOptions {
  circuitUrl: string;
  serverUrl?: string;
  mode?: ProverMode;
  /** auto mode: give up on local proving after this long (default 60 s). */
  browserTimeoutMs?: number;
  onStatus?: (s: string) => void;
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * bb.js starts its thread pool as workers nested in its main worker. Some
 * browsers cannot start nested workers from a URL (seen: the Claude desktop
 * app's embedded Chromium 156), and multithreaded proving then hangs forever.
 */
export function nestedWorkersWork(timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./probe.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return resolve(false);
    }
    const done = (ok: boolean) => (clearTimeout(t), w.terminate(), resolve(ok));
    const t = setTimeout(() => done(false), timeoutMs);
    w.onmessage = (e) => done(e.data === "nested ok");
    w.onerror = () => done(false);
  });
}

export function createBrowserProver(o: BrowserProverOptions) {
  let ready: Promise<{ noir: Noir; backend: UltraHonkBackend; threads: number }> | undefined;
  const load = () =>
    (ready ??= (async () => {
      const circuit = (await (await fetch(o.circuitUrl)).json()) as CompiledCircuit;
      const multi = globalThis.crossOriginIsolated && (await nestedWorkersWork());
      const threads = multi ? Math.min(navigator.hardwareConcurrency || 4, 16) : 1;
      return { noir: new Noir(circuit), backend: new UltraHonkBackend(circuit.bytecode, { threads }), threads };
    })().catch((e) => {
      ready = undefined;
      throw e;
    }));
  const reset = () => {
    const r = ready;
    ready = undefined;
    void r?.then((x) => x.backend.destroy()).catch(() => undefined);
  };

  async function inBrowser(inputs: unknown, timeoutMs?: number): Promise<ProveResult> {
    const t0 = performance.now();
    const run = (async () => {
      const { noir, backend, threads } = await load();
      o.onStatus?.(threads > 1 ? `Proving on this device (${threads} threads)…` : "Proving on this device…");
      const { witness } = await noir.execute(inputs as InputMap);
      const p = await backend.generateProof(witness, { keccak: true });
      const publicInputs = new Uint8Array(p.publicInputs.length * 32);
      p.publicInputs.forEach((h, i) => {
        const hex = h.replace(/^0x/, "").padStart(64, "0");
        for (let j = 0; j < 32; j++) publicInputs[i * 32 + j] = parseInt(hex.slice(j * 2, j * 2 + 2), 16);
      });
      return { proof: p.proof, publicInputs, via: "browser" as const, ms: performance.now() - t0 };
    })();
    if (!timeoutMs) return run;
    let t: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error("browser proving timed out")), timeoutMs)));
    return Promise.race([run, timeout]).finally(() => clearTimeout(t));
  }

  async function onServer(inputs: unknown): Promise<ProveResult> {
    if (!o.serverUrl) throw new Error("no prover server configured");
    o.onStatus?.("Proving on the Sesame prover server…");
    const t0 = performance.now();
    const res = await fetch(`${o.serverUrl}/prove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inputs }) });
    const j = (await res.json()) as { proof: string; publicInputs: string; error?: string };
    if (!res.ok) throw new Error(j.error ?? `prover server HTTP ${res.status}`);
    return { proof: b64(j.proof), publicInputs: b64(j.publicInputs), via: "server", ms: performance.now() - t0 };
  }

  return {
    /** Loads the circuit and picks the thread count ahead of time. */
    warmup: () => load().then(() => undefined),
    async prove(inputs: unknown, mode: ProverMode = o.mode ?? "auto"): Promise<ProveResult> {
      if (mode === "server") return onServer(inputs);
      if (mode === "browser") return inBrowser(inputs);
      try {
        return await inBrowser(inputs, o.browserTimeoutMs ?? 60_000);
      } catch (e) {
        if (!o.serverUrl) throw e;
        reset();
        return onServer(inputs);
      }
    },
    terminate: reset,
  };
}
