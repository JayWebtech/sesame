// Measures witness generation + UltraHonk (keccak, non-ZK) proving with bb.js in Node,
// and verifies the proof. Prints JSON lines consumed by docs/benchmarks.md.
import os from "node:os";
import { UltraHonkBackend } from "@aztec/bb.js";
import { buildCircuitInputs } from "@sesame-wallet/crypto-utils";
import { circuit, makeIssuer, makeToken, noir } from "../test/helpers.js";

const threads = Number(process.env.BB_THREADS ?? os.cpus().length);
const issuer = await makeIssuer();
const t = await makeToken(issuer);
const { inputs } = await buildCircuitInputs({ jwt: t.jwt, jwkN: issuer.n, salt: t.salt, ephPubkey: t.ephPubkey, maxValidUntil: t.maxValidUntil, randomness: t.randomness });

let t0 = performance.now();
const { witness } = await noir.execute(inputs);
const witnessMs = performance.now() - t0;

const backend = new UltraHonkBackend(circuit.bytecode, { threads });
t0 = performance.now();
const proof = await backend.generateProof(witness, { keccak: true });
const proveMs = performance.now() - t0;
t0 = performance.now();
const ok = await backend.verifyProof(proof, { keccak: true });
const verifyMs = performance.now() - t0;
console.log(JSON.stringify({
  runtime: `node ${process.version} bb.js`, machine: `${os.cpus()[0]?.model} x${os.cpus().length}, ${Math.round(os.totalmem() / 2 ** 30)} GiB`,
  threads, witnessMs: Math.round(witnessMs), proveMs: Math.round(proveMs), verifyMs: Math.round(verifyMs),
  proofBytes: proof.proof.length, publicInputs: proof.publicInputs.length, ok,
}));
await backend.destroy();
