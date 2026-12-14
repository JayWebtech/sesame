# Progress

_Last updated 2026-12-12._ Git was not initialised, at the owner's request.

## Done

- Noir OIDC circuit, 14 tests, committed fixtures and VK.
- Contracts: `jwk_registry` (22 tests), `zk_verifier` (4), `sesame_account` (31, incl.
  TS/Rust encoding vectors), `sesame_factory` (5), deployed to testnet.
- Services: dev-oidc, salt-service, prover-server, relayer, watcher, shared kit; 26 tests.
- Packages: crypto-utils (8), providers (6), sdk (13), prover-web.
- Testnet E2E passes (`pnpm e2e`, last run in `deployments/e2e-last-run.json`).
- Wallet: 9 screens, sign-in, sessions, providers, protect checklist with correlation
  warnings, recovery centre, lost-device, key-rotation demo, debug drawer.
- Demo dApp: "Tip a creator", verified on testnet.
- `pnpm demo` verified on the build machine; `docker compose up` verified (wallet sign-in and dApp tip on testnet through the container).
- Fresh-install bugs found by the Docker run and fixed: root `pnpm build` skipped `services/kit`; Vite discovered `noir_js` late and reloaded mid-sign-in.
- Hosted demo on Railway (https://sesame-production-54071bc8.up.railway.app): `scripts/serve.sh` builds the apps for the public URL and Caddy serves them with the services under `/api/`. Browser sign-in verified there (2026-12-14).
- CI green on GitHub (contracts, TypeScript, circuit).
- Browser proving hang fixed: bb.js no longer runs inside our own worker, and nested-worker support is probed before going multithreaded.
- Docs: README, AGENTS.md, architecture, providers, threat model, benchmarks, deployments, spikes.

## Mocks, stubs, test-only parts (also in README "Limitations")

| What | Where | Label |
|---|---|---|
| Testnet faucet (relayer sends 100 XLM to a new account) | `services/relayer/src/server.ts`, `packages/sdk/src/services.ts` | `// MOCK:` |
| `submit_key_with_proof` (zkTLS key updates) returns an error: no web-proof verifier | `contracts/jwk_registry/src/lib.rs` | `/// MOCK:` |
| Dev Test Issuer with a committed private key | `services/dev-oidc`, `services/dev-oidc/keys/dev-test-key.json` | TEST ONLY in code and UI |
| Software WebAuthn authenticator used by the E2E script | `scripts/test-authenticator.ts` | TEST AUTHENTICATOR |
| Demo account config: 2-minute recovery delay | `scripts/deploy-testnet.ts` | demo banner in the wallet |
| Demo dApp creator = the deployer's account | `apps/demo-dapp/src/main.ts` | code comment |

## Not done / risks

- Real providers: Google and Apple tested by hand on the hosted demo (Dec 14); Facebook, Microsoft, Twitch have no client ids.
- E2E links one provider (Dev issuer); the spec asks for two (Dev + Google).
- Watchers run on one machine; registry admin is a single key.
- Non-ZK UltraHonk: proofs may leak private-input information.
- Passkey screens of the wallet were not clicked through in a browser (no platform
  authenticator in the test browser); the E2E covers the same calls.
- Hosted demo (Railway) is a single container: faucet can run dry; rate limits trust `X-Forwarded-For`.
- Browsers that cannot start nested Web Workers (seen: Claude desktop pane, Chromium 156) prove single-threaded (13 s). Root cause and fix in docs/benchmarks.md. Not yet measured on Safari or phones.
- Mobile proving not measured; UI not tested on a phone.
- Session seeds stored in localStorage.
- Built before the hackathon start date (Dec 14).
