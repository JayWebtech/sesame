# Plan

Milestones from the build prompt (Section 11), with what exists today. The prompt
asked to wait for approval of this plan; the owner instead said "just build", so
the plan below was written after the fact and records status.

> Hackathon rule: only work done during the hackathon (from Dec 14) is scored.
> This code was written on **Dec 12**. Decide with the organisers how to treat it.

| Milestone | Acceptance | Status |
|---|---|---|
| M0 Spikes | Circuit proves a dev JWT; verifier cost on testnet; go/no-go | Done (docs/spikes.md). Real Google/Facebook tokens: not captured. |
| M1 Circuit | Issuer-agnostic, tests with dev fixtures and real tokens | Done with dev fixtures (14 tests). Real tokens: pending client ids. |
| M2 Registry + watchers + dev-oidc | Rotation demo on testnet | Done; rotation demo verified in the wallet. Watchers on one host. |
| M3 Account + factory | Identities, sessions, recovery delay/cancel/finalize, guardians, negative tests with real proofs | Done (31 + 5 contract tests). |
| M4 Web prover | Worker, multithreading, server fallback | Done; verified in a browser, proof accepted on-chain. |
| M5 E2E on testnet | Create, link, lost device, recover, cancel, recover, finalize, new passkey, pay | Done with the Dev issuer (`pnpm e2e`). Google: pending client id. Links one provider, not two. |
| M6 Relayer | Fee sponsorship, zero-XLM flow | Done (relayer pays all fees). Facebook: pending app id. |
| M7 SDK + demo dApp | Package + "Tip a creator" < 50 lines | Done (34 lines). |
| M8 Hardening | Threat model, correlation warnings, rate limits, negative tests | Done; not audited. |
| M9 Frontend | All 9 screens, debug panel, benchmarks | Done; not tested on a phone. |
| M10 Stretch | zkTLS, GitHub, PRF salt, … | Not started. |
| M11 Docs | README, AGENTS.md, providers, architecture, deployments | Done. |
| M12 Fresh-clone test | `pnpm demo` on a clean machine | Partly: `docker compose up` from a clean image works end to end; not yet on a second machine. |

## Next tasks, in order

1. Create Google and Facebook OAuth clients; capture real tokens; run the E2E with Google.
2. Run three watchers on three hosts; move the registry admin to a multisig.
3. Measure browser proving on Safari and phones; fresh-clone test on a second machine following only the README.
4. Measure proving on a mid-range Android phone and an iPhone.
5. Switch to the ZK UltraHonk flavour once the Soroban verifier supports it.
