# Benchmarks

Every number below comes from a script in this repository, run on the machine
named. Raw output is kept in `deployments/` where a script writes it.

**Machine:** Apple M4 (10 cores), 16 GiB, macOS 26.3, Node 26.12.1.
**Browser:** the Claude desktop app's built-in Chromium pane, cross-origin isolated.
**Mobile:** not measured yet.

## Circuit (`circuits/oidc_jwt`, Noir 1.0.0-beta.9, bb 0.87.0)

| Metric | Value | Source |
|---|---|---|
| ACIR opcodes | 92,022 | `nargo info` (`scripts/build-circuit.sh`) |
| UltraHonk circuit size | 237,781 gates | `bb gates` |
| Max signed JWT data | 1,536 bytes | `CIRCUIT.MAX_DATA_LENGTH` |
| Proof size | 14,592 bytes | all provers |
| Public inputs | 7 fields = 224 bytes | |
| Compiled circuit (JSON) | committed `target/oidc_jwt.json` | |

## Proving time (one login proof)

| Prover | Threads | Witness | Prove | Total | Source |
|---|---|---|---|---|---|
| bb.js in Node | 10 | 0.82 s | 4.44 s | 5.3 s | `circuits/oidc_jwt/scripts/bench-prove.ts` |
| bb.js in Node | 1 | 0.82 s | 12.44 s | 13.3 s | same, `BB_THREADS=1` |
| Native `bb` via prover-server (HTTP, incl. witness) | 10 | | | 2.0–2.2 s | `scripts/e2e.ts` (5 runs) |
| Browser: headless Chrome 159, first proof | 10 | | | 9.6 s | `createBrowserProver` over CDP (2026-12-14) |
| Browser: headless Chrome 159, warm | 10 | | | 4.3 s | same |
| Browser: Claude desktop pane (Chromium 156), wallet sign-in | 1 | | | 13.3 s | wallet Debug panel (2026-12-14) |
| Browser (old worker-based prover, 2026-12-12), warm | 10 | | | 5.1 s | this proof was verified on-chain |

The wallet proves in the browser first (`VITE_PROVER_MODE=auto`) and falls back to
the prover server after 60 s or on error. It uses one thread when the page is not
cross-origin isolated, or when the browser cannot start nested Web Workers:

bb.js runs its wasm in a worker and starts its thread pool as workers nested
inside that one. The Claude desktop app's embedded Chromium 156 cannot start a
nested worker from a URL (blob URLs work; real Chrome 159 starts both), so on
2026-12-14 multithreaded proving hung there forever. Our old prover also wrapped
bb.js in its own worker, which nested even single-threaded bb.js and hung. Fix:
`packages/prover-web` now runs bb.js from the page (bb.js already proves off the
main thread) and probes nested-worker support first (`nestedWorkersWork()`).

## On-chain cost (testnet, Protocol 30)

From `scripts/e2e.ts` (resource fee is what the relayer pays, from simulation;
1 XLM = 10,000,000 stroops).

| Operation | CPU instructions | Resource fee |
|---|---|---|
| UltraHonk `verify` alone | 91.3M (limit 400M) | 0.0061 XLM | 
| `create_account` (factory) | 3.6M | 0.102 XLM |
| `link_identity` (passkey + proof) | 101.0M | 0.276 XLM |
| `activate_session` (proof) | 95.5M | 0.085 XLM |
| Session payment (ed25519 session key + spending-limit policy) | 3.6M | 0.118 XLM |
| `start_recovery` (proof) | 95.1M | 0.057 XLM |
| `cancel_recovery` (passkey) | 6.4M | 0.0015 XLM |
| `finalize_recovery` | 4.0M | 0.024 XLM |
| `add_guardian` (passkey) | 6.3M | 0.068 XLM |
| Passkey payment | 5.6M | 0.0018 XLM |

`verify` alone comes from `scripts/measure-verify.ts` (simulation). Fees include
rent for new storage entries, which is why first writes cost more than repeats.

## Contract sizes (release WASM)

| Contract | Bytes | Upload fee |
|---|---|---|
| `sesame_account` | 63,171 | 10.30 XLM |
| `zk_verifier` | 22,530 | 5.46 XLM |
| `jwk_registry` | 15,964 | 3.35 XLM |
| `policy_spending_limit` | 15,815 | 2.41 XLM |
| `verifier_webauthn` | 11,280 | 2.97 XLM |
| `sesame_factory` | 9,223 | 1.98 XLM |
| `verifier_ed25519` | 1,240 | 0.0009 XLM |

## Lessons the numbers taught

- `storage().instance().extend_ttl()` also extends the contract's code entry.
  On a 63 KB account that charged the user about 34 XLM per call; accounts now
  extend only their instance (`extend_ttl_for_contract_instance`).
- An over-limit session payment is refused inside `__check_auth`; the host
  reports `Error(Auth, InvalidAction)`, not the policy's own error code.
