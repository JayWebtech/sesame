# AGENTS.md

Guide for coding agents and contributors working in this repository.

## Layout

```
circuits/oidc_jwt     Noir circuit (+ vendored noir-jwt in circuits/vendor/jwt), TS tests, fixtures
contracts/            Soroban contracts: jwk_registry, zk_verifier, sesame_account, sesame_factory,
                      shared, and OpenZeppelin verifier/policy copies
packages/             crypto-utils, providers, prover-web, sdk (@sesame-wallet/sdk)
services/             kit, dev-oidc, salt-service, prover-server, relayer, watcher
apps/                 wallet (Vite + React), demo-dapp
scripts/              deploy, e2e, demo, benchmarks, provider checks
deployments/          testnet.json (source of truth for addresses), costs, last E2E run
docs/                 architecture, providers, threat model, benchmarks, deployments, spikes
```

## Toolchain (pinned)

| Tool | Version |
|---|---|
| Node | ≥ 22 (built with 26.12) |
| pnpm | 10.34.5 |
| Rust | 1.97.1 + `wasm32v1-none` |
| stellar-cli | 30.0.1 |
| nargo | 1.0.0-beta.9 (`noirup -v 1.0.0-beta.9`) |
| bb | 0.87.0 (`bbup -v 0.87.0`), optional: the prover falls back to bb.js |

## Commands

```bash
pnpm install
pnpm build                 # packages/* and services/kit (consumed from dist/)
pnpm test                  # every TS package (circuit tests need nargo + bb)
stellar contract build --package sesame-account   # factory tests import its WASM
cargo test --workspace
pnpm demo:seed             # local relayer key + salt secret in .env.testnet.local, funded by Friendbot
pnpm demo                  # wallet :3000, dApp :3001, services :4000-4400
pnpm e2e                   # full flow on testnet (about 4 minutes, uses the recovery delay)
bash scripts/serve.sh      # hosted mode behind one port (needs SESAME_PUBLIC_URL); the Docker image runs it on Railway
pnpm circuit:build         # recompile circuit, regenerate fixtures + VK (then redeploy zk_verifier)
pnpm deploy:testnet        # fresh deployment, rewrites deployments/testnet.json
pnpm exec tsx scripts/check-providers.ts   # check providers' discovery docs and JWKS
```

## Environment

All variables are listed in [`.env.example`](.env.example). None are needed for the
demo. Secrets for local services are generated into `.env.testnet.local` (mode 600,
gitignored). Never put secrets in `.env.example` or any committed file.

## Rules

- Never log JWTs, salts, proofs, circuit inputs, seeds or keys. Use `log()` from
  `@sesame/service-kit`; it redacts fields with those names.
- Every check gets a negative test (contracts, services, SDK).
- Label anything mocked, stubbed or test-only with `// MOCK:` (or TEST ONLY) and add
  it to PROGRESS.md and the README "Limitations" section.
- TS auth encoding must stay byte-identical to Rust: `packages/sdk/test/vectors.test.ts`
  and `contracts/sesame_account/src/test.rs::sdk_encoding_vectors` pin the same hex.
- A circuit change means a new VK: rerun `pnpm circuit:build`, contract tests, and redeploy.
- Contract storage: extend only instance TTL from user calls
  (`extend_ttl_for_contract_instance`); code TTL is the operator's job.
- Addresses come from `deployments/testnet.json`; do not hardcode contract IDs.
