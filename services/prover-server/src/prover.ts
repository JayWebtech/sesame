/**
 * Server-side fallback prover. Native `bb` (UltraHonk, keccak transcript, the
 * flavor the Soroban verifier accepts) when available; bb.js otherwise.
 * The server sees the ID token and salt it proves for: browser proving
 * (packages/prover-web) is the private default, this is the fast fallback.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { UltraHonkBackend } from "@aztec/bb.js";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";

const run = promisify(execFile);

export interface Proof {
  proof: Uint8Array;
  publicInputs: Uint8Array;
}

export interface Prover {
  readonly kind: "native" | "wasm";
  prove(inputs: InputMap): Promise<Proof>;
}

export const EXPECTED_INPUTS = [
  "data", "base64_decode_offset", "pubkey_modulus_limbs", "redc_params_limbs", "signature_limbs",
  "salt", "jwt_randomness", "issuer_hash", "jwk_fingerprint", "aud_hash", "address_seed",
  "eph_pubkey_hi", "eph_pubkey_lo", "max_valid_until",
] as const;

export class NativeProver implements Prover {
  readonly kind = "native";
  private noir: Noir;
  constructor(readonly circuitPath: string, readonly circuit: CompiledCircuit, readonly bb: string) {
    this.noir = new Noir(circuit);
  }
  async prove(inputs: InputMap): Promise<Proof> {
    const { witness } = await this.noir.execute(inputs);
    const dir = await mkdtemp(join(tmpdir(), "sesame-prove-"));
    try {
      await writeFile(join(dir, "w.gz"), witness);
      await run(this.bb, ["prove", "--scheme", "ultra_honk", "--oracle_hash", "keccak", "--output_format", "bytes",
        "-b", this.circuitPath, "-w", join(dir, "w.gz"), "-o", dir], { timeout: 120_000 });
      return { proof: await readFile(join(dir, "proof")), publicInputs: await readFile(join(dir, "public_inputs")) };
    } finally {
      await rm(dir, { recursive: true, force: true }); // the witness contains the token and salt
    }
  }
}

export class WasmProver implements Prover {
  readonly kind = "wasm";
  private noir: Noir;
  private backend: UltraHonkBackend;
  constructor(circuit: CompiledCircuit, threads?: number) {
    this.noir = new Noir(circuit);
    this.backend = new UltraHonkBackend(circuit.bytecode, { threads });
  }
  async prove(inputs: InputMap): Promise<Proof> {
    const { witness } = await this.noir.execute(inputs);
    const p = await this.backend.generateProof(witness, { keccak: true });
    const pi = new Uint8Array(p.publicInputs.length * 32);
    p.publicInputs.forEach((h, i) => pi.set(Buffer.from(h.replace(/^0x/, "").padStart(64, "0"), "hex"), i * 32));
    return { proof: p.proof, publicInputs: pi };
  }
}

export async function loadProver(circuitPath: string, bbPath?: string): Promise<Prover> {
  const circuit = JSON.parse(await readFile(circuitPath, "utf8")) as CompiledCircuit;
  if (bbPath && existsSync(bbPath)) return new NativeProver(circuitPath, circuit, bbPath);
  return new WasmProver(circuit);
}

/** Shape check before witness generation (noir_js checks types and ranges). */
export function validateInputs(x: unknown): InputMap {
  if (typeof x !== "object" || x === null || Array.isArray(x)) throw new Error("inputs must be an object");
  const keys = Object.keys(x).sort();
  const want = [...EXPECTED_INPUTS].sort();
  if (keys.length !== want.length || keys.some((k, i) => k !== want[i])) throw new Error("inputs have unexpected fields");
  return x as InputMap;
}
