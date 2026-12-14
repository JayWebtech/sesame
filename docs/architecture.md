# Architecture

```mermaid
flowchart LR
  subgraph Browser
    W[Wallet / dApp] --> EK["Ephemeral ed25519 key<br/>nonce = Poseidon2(eph_pk, expiry, randomness)"]
    W --> PW[prover-web<br/>Noir + bb.js, own workers]
  end
  W -- redirect, nonce --> P[OIDC provider<br/>Google, Facebook, Dev Test Issuer]
  P -- ID token --> W
  W -- ID token --> S[salt-service<br/>HMAC salt per iss/aud/sub]
  PW -. fallback .-> PS[prover-server<br/>native bb]
  W -- signed tx --> R[relayer<br/>pays fees]
  R --> A[sesame_account]
  A --> V[zk_verifier<br/>UltraHonk]
  A --> G[jwk_registry]
  A --> F[sesame_factory<br/>create + identity index]
  WA[3 watchers] -->|"JWKS fingerprints, 2-of-3 votes"| G
  WA -- poll --> P
```

## What the proof says

The Noir circuit (`circuits/oidc_jwt`, built on a vendored `noir-jwt`) proves, without
revealing the token:

1. the JWT's RS256 signature verifies under an RSA-2048 key whose Poseidon2
   fingerprint is public input `jwk_fingerprint`;
2. `iss` hashes to `issuer_hash`, `aud` hashes to `aud_hash`;
3. `address_seed = Poseidon2(sub_hash, aud_hash, salt)`, so the chain sees a
   stable pseudonym, never the email or `sub`;
4. the token's `nonce` equals `Poseidon2(eph_pubkey_hi, eph_pubkey_lo, max_valid_until, randomness)`:
   the proof is bound to one ephemeral ed25519 key and one expiry.

Seven public inputs (224 bytes): `issuer_hash, jwk_fingerprint, aud_hash,
address_seed, eph_pubkey_hi, eph_pubkey_lo, max_valid_until`.

## Contracts (`contracts/`, soroban-sdk 28, OpenZeppelin stellar-accounts 0.8)

| Contract | Job |
|---|---|
| `zk_verifier` | Wraps the Soroban UltraHonk verifier with the circuit's VK fixed at deploy. `verify(proof, public_inputs)`; `vk_hash()` lets integrators pin the circuit. |
| `jwk_registry` | Per issuer: allowed `aud` hashes, keys by `kid` with fingerprint and status. Watchers vote (`submit_key`); at threshold a key is Pending, then Active after the activation delay. The admin can cancel a pending key, disable an issuer and replace the watcher set, but cannot vote a key in directly. Keys missing from the JWKS are retired after a grace period (`report_missing`). |
| `sesame_account` | An OZ smart account. Rule 0: passkey admin (WebAuthn verifier). Identities: one per issuer, stored as `(address_seed, aud_hash)`. Sessions: an ed25519 rule scoped to the session token's `transfer`, capped by the spending-limit policy, expiring at `max_valid_until`. Recovery: start with a proof plus an ephemeral-key signature, wait `recovery_delay_secs`, then anyone may finalize; the passkey, another linked identity or a guardian can cancel; N independent approvals finalize at once. |
| `sesame_factory` | Deploys accounts at an address derived from the passkey; keeps the `(issuer_hash, address_seed) -> account` index used for sign-in on a new device. |

Every proof check runs in this order and fails closed: identity linked and seed/aud
match → registry allows aud and key → expiry window → ephemeral key unused → proof verifies.

## Services (`services/`)

| Service | Port | Trust | Notes |
|---|---|---|---|
| `dev-oidc` | 4000 | none (TEST ONLY) | Real OIDC with a committed key; admin API for rotation. |
| `salt-service` | 4100 | privacy + availability | Verifies the ID token (JWKS, RS256, aud allow-list, 60 s skew), returns `HMAC(master, iss‖aud‖sub)`. Rate limits per IP and per subject. |
| `prover-server` | 4200 | privacy (sees the token) | Fallback only. Native `bb` if present, otherwise bb.js. Queue cap, no input logging. |
| `watcher` | 4300 (health) | M-of-N honest | Polls each JWKS, votes on new keys, reports missing ones, alerts on fingerprint conflicts. |
| `relayer` | 4400 | liveness only | Re-simulates in enforce mode, fee cap, contract/method allow-list, refuses source-account auth. MOCK testnet faucet. |

`services/kit` holds the shared HTTP server, rate limiter and a logger that redacts
fields named like tokens, salts, secrets, proofs or inputs.

## Client packages (`packages/`)

| Package | Job |
|---|---|
| `crypto-utils` | Poseidon2 (bb.js), JWT parsing, circuit input building, public-input layout. |
| `providers` | Provider registry (issuers, endpoints, client-id env vars), auth URL builder. |
| `prover-web` | Browser prover: bb.js (which proves in its own Web Worker), multithreaded when the page is cross-origin isolated and nested workers start, server fallback. |
| `sdk` (`@sesame-wallet/sdk`) | Typed contract calls, OZ auth-entry signing (byte-identical to Rust, vector-tested), WebAuthn helpers, relayer/salt/prover clients, correlation warnings, `signInWithProvider` / `completeSignIn`. |

### SDK names versus the spec's wishlist

| Spec name | SDK |
|---|---|
| `createPasskeyAccount` | `createPasskey()` + `sesame.createAccount(publicKey)` |
| `listProviders` | `enabledProviders(env)` (`@sesame-wallet/providers`) |
| `linkProvider` / `unlinkProvider` | `sesame.linkIdentity(owner, proof)` / `sesame.unlinkIdentity(owner, issuerHash)` |
| `signInWithProvider` | `signInWithProvider()` + `completeSignIn(sesame)` |
| `startRecovery` / `approveRecovery` | `sesame.startRecovery` / `approveRecoveryWithIdentity`, `approveRecoveryAsGuardian` |
| `cancelRecovery` / `finalizeRecovery` | `cancelRecoveryAsOwner`, `cancelRecoveryWithIdentity` / `finalizeRecovery` |
| `addGuardian` / `revokeSession` | `sesame.addGuardian` / `sesame.revokeSession` |
| `getSecurityStatus` | `sesame.status(account)` + `correlationWarnings(...)` |

## Flows

- **Create:** passkey (WebAuthn) → factory `create_account` through the relayer.
- **Link provider:** redirect with nonce → ID token → salt → proof → `link_identity`,
  authorized by the passkey; the factory indexes `(issuer_hash, address_seed)`.
- **Sign in on a new device:** proof → factory `lookup` → `activate_session` (the proof
  is the authorization) → payments signed by the ephemeral key, capped per day.
- **Recover:** new passkey on the new device → proof + ephemeral signature over
  `recovery_message("recover", new_passkey)` → `start_recovery` → wait or collect
  approvals → `finalize_recovery` swaps the admin passkey and clears sessions.
- **Key rotation:** provider publishes a key → watchers vote → Pending → Active after
  the delay → old key retired after the grace period once it leaves the JWKS.
