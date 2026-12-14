# Threat model

> **Not audited.** Sesame is hackathon software. Do not hold real funds with it.

## Assets

1. **Funds** held by each Sesame account.
2. **Account control**: the passkey admin rule, the right to start or finish recovery.
3. **Privacy**: the link between a person's provider identity (email, `sub`) and their Stellar address.

## Trust assumptions

| Party | Trusted for | If it misbehaves |
|---|---|---|
| Each OIDC provider | Issuing tokens only to the real user | It can sign in as any of its users: sessions (capped) and recovery (delayed, cancellable). |
| Watchers | At least M of N honest (2 of 3 on testnet) | Colluding watchers can install a fake key: same impact as a malicious provider, after the activation delay. |
| Registry admin | Issuer config, watcher set, cancelling pending keys, disabling issuers | Cannot vote keys in or touch accounts, but could appoint colluding watchers (then the activation delay is the window to notice). Testnet uses a single key; production needs a multisig with a timelock. |
| Salt service | Privacy (knows `sub` ↔ salt) and availability | Compromise links identities to addresses, but cannot move funds. |
| Prover server | Privacy of the token it proves (fallback only) | Sees one ID token; cannot use it without the ephemeral private key. |
| Relayer | Liveness only | Can refuse to relay; cannot change what the user signed (auth entries are signed by the account). |
| Dev Test Issuer | **Nothing.** TEST ONLY | Its private key is public. It must never be registered on mainnet. |

## Attacks and mitigations

| Attack | Mitigation | Tested by |
|---|---|---|
| **Watcher collusion** installs an attacker key | Activation delay (300 s testnet) with admin `cancel_pending`; conflicting fingerprints alert; sessions are spend-capped; recovery is delayed and cancellable. Future: zkTLS key proofs (`submit_key_with_proof`, stub today). | registry tests (votes, threshold, cancel, conflict) |
| **Stolen ID token** | The proof binds the token's nonce to an ephemeral public key; using it needs the matching private key. Expiry `max_valid_until`. | circuit tests (wrong nonce); account tests |
| **Replayed proof** | Each ephemeral key can be used once per account (`is_eph_used`); proofs expire. | account tests; testnet E2E (`#107`) |
| **Front-running** a proof transaction | Harmless: the proof only helps the account it is bound to; session keys still need the private key. | |
| **Malicious OAuth client** (another app's tokens) | Registry keeps an `aud` allow-list per issuer; the account stores `aud_hash` per identity. | registry and account tests (wrong aud) |
| **Provider account takeover** | Sessions only move the session token up to the daily cap (100 XLM testnet); recovery waits `recovery_delay_secs` and the passkey, another provider or a guardian can cancel. | E2E: over-limit refused; cancel then recover |
| **Correlated failure** (passkey and recovery at the same company) | Several independent providers, guardians, and wallet warnings (`correlationWarnings`). | SDK tests |
| **Salt service compromise** | Privacy loss only. Users can download a recovery kit with their salts. | salt-service tests |
| **Salt service forgery** (fake token) | Verifies RS256 against the provider JWKS, issuer and aud allow-list, length cap, `alg=none` refused. | salt-service tests (6) |
| **Relayer abuse** | Allow-listed contracts and methods, fee cap, per-IP rate limit, enforce-mode re-simulation, no source-account credentials, testnet-only faucet once per day. | relayer policy tests |
| **Cross-issuer key confusion** | Registry and account state are keyed by `issuer_hash`; the fingerprint must be valid for that issuer. | registry tests |
| **State archival** | Accounts extend their own instance on use; the operator extends contract code TTL (see deployments.md). | |
| **Verifier version mismatch** | Pinned Noir, bb, bb.js and verifier versions; contract tests verify real committed proofs; CI checks the compiled circuit matches. | contract tests, CI |
| **Proof privacy** | The verifier uses the **non-ZK** UltraHonk flavour, so a proof may leak information about private inputs (token, salt). Known limitation; the ZK flavour is the fix. | |

## If a component disappears

| Gone | Effect | Why funds stay safe / how to revive |
|---|---|---|
| **Watchers** | New provider keys stop arriving; logins break after the provider rotates. | The passkey still works. Anyone with a registered watcher key, or a new watcher set chosen by the admin, can resume. |
| **Salt service** | New proofs cannot be made (salt unknown). | Passkey still works. Users with the recovery kit have their salts; anyone can run a salt service with the same master secret. |
| **Prover server** | None for users with a modern browser. | Proving runs in the browser. |
| **Relayer** | Users must pay their own fees. | Accounts are ordinary contracts; any Stellar client can submit. |
| **A provider** | That provider's sessions and recovery stop. | Other providers, guardians and the passkey still work: the reason Sesame asks for several. |
| **The Sesame team** | No new releases. | Everything is open source, contracts are non-upgradeable by the team (the factory template change affects only new accounts), and every service can be run by anyone. |

## Out of scope / known gaps

- No formal audit, no fuzzing yet.
- Registry admin is a single key on testnet.
- Watchers run on one machine today.
- Ephemeral session seeds live in browser storage (localStorage in the wallet).
