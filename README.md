# Sesame

**Open your Stellar wallet with a passkey. Get back in with Google, Facebook or a
friend if you lose it. Nobody holds your keys, not even us.**

Sesame turns accounts people already have into a self-custodial recovery and
sign-in method for Stellar passkey smart accounts. Your phone's passkey controls
the wallet. If the phone is lost, you sign in with a provider you linked earlier;
a zero-knowledge proof of that sign-in starts a recovery that finishes after a
waiting period, unless your passkey, another provider or a guardian cancels it.
The same proof can open a short, spend-capped session on a new device. The chain
never sees your email, and the provider never sees your wallet.

_GIF / video: not recorded yet._

> **Testnet only. Not audited.** Built for Stellar Hacks: Full Orbit (DoraHacks, Dec 2026).

## The problem

- Passkeys live in one company's cloud (iCloud, Google). Lose that account or the
  device and a passkey-only wallet is gone.
- "Social login" wallets usually mean a company holds or shares your key.
- Recovery that depends on the same company as your passkey fails at the same time
  (correlated failure).

## How Sesame works

```mermaid
flowchart LR
  A[Provider sign-in<br/>nonce = hash of ephemeral key] --> B[ID token]
  B --> C[ZK proof in the browser<br/>token valid, key fingerprint, pseudonym]
  C --> D[jwk_registry<br/>keys voted in by watchers]
  C --> E[sesame_account]
  E --> F[Session: capped payments<br/>signed by the ephemeral key]
  E --> G[Recovery: waiting period,<br/>cancellable, then new passkey]
```

1. The browser makes a throwaway ed25519 key and puts its hash in the sign-in `nonce`.
2. The provider returns an ID token. A Noir circuit proves, in the browser, that the
   token is validly signed by the provider's current key, that it commits to the
   throwaway key, and derives a stable pseudonym `Poseidon2(sub, aud, salt)`.
3. Three independent watchers copy providers' signing keys to the `jwk_registry`
   contract (2 of 3 must agree, then a delay).
4. The `sesame_account` contract checks the proof against the registry and the
   UltraHonk verifier, then opens a session or starts a recovery.

Details: [docs/architecture.md](docs/architecture.md).

## Providers

| Provider | Status |
|---|---|
| Dev Test Issuer | **Working on testnet. TEST ONLY**: its signing key is public so anyone can try the flow without OAuth setup. Marked with a yellow tag everywhere. Hidden in the wallet and dApp once a real provider is set up. |
| Google | Supported in code; discovery and JWKS checked. Needs an OAuth client id; not yet tested with a real token. |
| Facebook | Supported in code; discovery and JWKS checked. Needs an app id; not yet tested with a real token. |
| Apple | Needs a paid developer account and a form_post endpoint. Not configured. |
| Microsoft (personal), Twitch | Stretch. Discovery checked; not configured. |

Without a client id a provider shows "Not configured" in the wallet. See
[docs/providers.md](docs/providers.md).

## Live demo

- Wallet: https://sesame-production-54071bc8.up.railway.app
- Demo dApp: https://sesame-production-54071bc8.up.railway.app/dapp/

It runs the same contracts on testnet with its own relayer and salt secret, so a
wallet made there is not the one you get locally. It offers Sign in with Google;
the Dev Test Issuer is hidden there because a real provider is set up. No
watchers run on it, so Google's key rotations reach the registry only while
`pnpm demo` runs somewhere with the watcher keys.

To host your own on [Railway](https://railway.com) (one service, built from the
`Dockerfile`; see [docs/deployments.md](docs/deployments.md#hosted-demo-railway)):

```bash
railway init -n sesame
railway add --service sesame
railway service link sesame
railway variables --set PORT=8080
railway volume add -m /data     # keeps the relayer key and salt secret across deploys
railway domain --port 8080
railway up
```

## Deployed contracts (Stellar testnet)

| Contract | ID |
|---|---|
| `jwk_registry` | [`CBCFWPRH…36VWF`](https://stellar.expert/explorer/testnet/contract/CBCFWPRHWWEXPFZY742YB7FPWVUYSNLZ5R4N7S2LZISXK6A4RIG36VWF) |
| `zk_verifier` | [`CCAZJ5ZI…TCBCDT`](https://stellar.expert/explorer/testnet/contract/CCAZJ5ZI6ZKSODTVQ3SU6DIPL2TJ6I53ZN2LEPLPKEBJQWWODXTCBCDT) |
| `sesame_factory` | [`CDBITWXX…UESJPOS`](https://stellar.expert/explorer/testnet/contract/CDBITWXXSJ23WOSGLC3HTBVMY6JATBVIIR6VRH3CQM6OXGIJ7UESJPOS) |
| WebAuthn verifier | [`CCHU3EHO…EBPYB`](https://stellar.expert/explorer/testnet/contract/CCHU3EHON2YC2NPFL6XVQZH46PF3FWS5J4LCAS7R65KUTUBZJ6UEBPYB) |
| Ed25519 verifier | [`CAD2QQDR…2RYYT`](https://stellar.expert/explorer/testnet/contract/CAD2QQDRMVJPMJ6YKUNQNAFD5G67CQLDRBFGN7BOH7UDN7RDXKV2RYYT) |
| Spending-limit policy | [`CBZYEGVY…CSLYSRV`](https://stellar.expert/explorer/testnet/contract/CBZYEGVYXGWZT6OMAIE5YZ5WJJEAWV5FAVYMGEHMFRM77J746CSLYSRV) |

Example transactions from the last end-to-end run:
[create account](https://stellar.expert/explorer/testnet/tx/5a722af88139cbef65fb89f35a222ab6cd9025067ae5ae6adaaad257b40b0279) ·
[link provider with ZK proof](https://stellar.expert/explorer/testnet/tx/76fd953ef63f62ae7b51fadf63b59a5574868e6150d625a7620580b226007bd4) ·
[open session](https://stellar.expert/explorer/testnet/tx/2547535c8e02edaa11110eee80be276ff0e476d4c106493a9b4f9097a61fff6f) ·
[session payment](https://stellar.expert/explorer/testnet/tx/8c3564510f95b474c6493d3adc4ee9a6c173aad531a5069e8a120fed1f119a1d) ·
[cancel recovery](https://stellar.expert/explorer/testnet/tx/c03371781d981f3b005e1cfe240a85a6bf8e545d05bed3f25af7d22d0a032cac) ·
[finalize recovery](https://stellar.expert/explorer/testnet/tx/08e6ba4a6f8e59d5a697933b06a97a6b5574c33bedbdef839793037760c36262) ·
[pay with new passkey](https://stellar.expert/explorer/testnet/tx/5f270e40b26d09c48a2d9393a35d28f2d9cf1ad4b014d5399b8c0f481a2d56d1).
All IDs and hashes: [docs/deployments.md](docs/deployments.md).

## How to run

Needs Node 22+ and pnpm 10 (`corepack enable`). Optional: native `bb` 0.87.0 for a
faster server prover.

```bash
pnpm install
```

```bash
pnpm demo
```

This builds the packages, creates a local relayer key funded by Friendbot (first
run only), and starts:

| Port | What |
|---|---|
| 3000 | Wallet |
| 3001 | Demo dApp "Tip a creator" |
| 4000 | Dev Test Issuer (OIDC) |
| 4100 | Salt service |
| 4200 | Prover server (fallback) |
| 4300 | Watchers' health, only if this machine has watcher keys |
| 4400 | Relayer |

Or with Docker (tested on Docker Desktop 29.9, Apple silicon; the server prover uses bb.js there):

```bash
docker compose up
```

**Try it:** open http://localhost:3000 → Create wallet (passkey) → Providers → Link
Dev Test Issuer (offered when no real provider is set up, or with
`VITE_SHOW_TEST_PROVIDER=1`) → Demo tools → Simulate lost device → Recover my account → wait 2
minutes → Finish recovery. Then open http://localhost:3001 to tip from
the same wallet with a sign-in session.

Every variable, with defaults, is in [`.env.example`](.env.example). The main ones:

| Variable | Default | Purpose |
|---|---|---|
| `SESAME_GOOGLE_CLIENT_ID`, `SESAME_FACEBOOK_APP_ID`, … | empty | Enables a real provider |
| `SESAME_ENABLE_DEV_ISSUER` | `1` | Services accept the Dev Test Issuer |
| `VITE_SHOW_TEST_PROVIDER` | empty | `1` offers the Dev Test Issuer in the wallet and dApp even when a real provider is set up |
| `VITE_PROVER_MODE` | `auto` | `browser`, `server` or `auto` (browser, then server) |
| `VITE_RELAYER_URL`, `VITE_SALT_URL`, `VITE_PROVER_URL` | localhost | Service URLs |
| `BB_PATH` | `~/.bb/bin/bb` | Native prover binary |
| `SESAME_PUBLIC_URL` | empty | Hosted mode: the URL people open (set automatically on Railway) |

Other commands: `pnpm test`, `cargo test --workspace`, `pnpm e2e` (full flow on
testnet), `pnpm deploy:testnet`. See [AGENTS.md](AGENTS.md).

## Architecture

| Component | Path | Job |
|---|---|---|
| OIDC circuit | `circuits/oidc_jwt` | Proves an ID token without revealing it |
| `jwk_registry` | `contracts/jwk_registry` | Provider keys, voted in by watchers |
| `zk_verifier` | `contracts/zk_verifier` | UltraHonk verification with a fixed VK |
| `sesame_account` | `contracts/sesame_account` | Passkey account + identities, sessions, recovery, guardians |
| `sesame_factory` | `contracts/sesame_factory` | Creates accounts; finds an account from a sign-in |
| Watchers | `services/watcher` | Copy providers' keys on-chain |
| Salt service | `services/salt-service` | Per-user salt so the pseudonym can't be guessed |
| Prover server | `services/prover-server` | Fallback for slow devices |
| Relayer | `services/relayer` | Pays fees, with strict allow-lists |
| SDK | `packages/sdk` | Everything a wallet or dApp needs |
| Wallet / dApp | `apps/` | The demo |

## Security

Funds stay safe if any one service disappears; a provider account takeover gives
at most a capped session and a recovery the owner can cancel. Biggest trust
assumption: watchers (2 of 3 honest). Full analysis, including what happens if the
Sesame team disappears: [docs/threat-model.md](docs/threat-model.md). **Not audited.**

## Benchmarks (Apple M4, testnet)

| | |
|---|---|
| Proof size | 14,592 bytes, 7 public inputs |
| Proving, browser (10 threads) | 5–10 s |
| Proving, native server | about 2 s |
| On-chain verify | 91.3M CPU of 400M |
| Link a provider | 101M CPU, 0.276 XLM |
| Session payment | 3.6M CPU, 0.118 XLM |
| Mobile proving | not measured yet |

Full table and method: [docs/benchmarks.md](docs/benchmarks.md).

## Limitations and honest status

- **Mocked or test-only:**
  - testnet faucet in the relayer (`// MOCK:`);
  - `submit_key_with_proof` (zkTLS) is a stub that always errors;
  - the Dev Test Issuer's private key is public;
  - the E2E script uses a software WebAuthn authenticator;
  - the demo config uses a 2-minute recovery delay.
- **Not tested with real providers:** no OAuth client ids yet. Google and Facebook
  work in code and their metadata was checked, but no real token has been proven.
- **Privacy:** the Soroban verifier accepts only the non-ZK UltraHonk flavour, so
  proofs may leak information about the token and salt.
- **Centralised pieces on testnet:** the three watchers run on one machine, and the
  registry admin is a single key, not a multisig.
- **Storage:** session keys are kept in the browser's localStorage.
- **Proving speed depends on the browser:** multithreaded proving needs nested
  Web Workers. Where they can't start (seen in the Claude desktop app's embedded
  Chromium 156) the wallet detects it and proves on one thread, about 13 s instead
  of 4–10 s. If local proving fails or takes over 60 s, `auto` mode uses the
  prover server, and the ID token then leaves the device.
- **Untested:** the wallet's passkey screens were not clicked through in a browser
  (the E2E covers the same calls), and nothing was tested on a phone.
- **Hosted demo:** one Railway container runs every service. Its testnet faucet can
  run dry, and its rate limits trust the `X-Forwarded-For` header, which a client
  can fake.
- **Deviations from the build prompt:** soroban-sdk 28 instead of 30 (OpenZeppelin
  and the verifier require it); Vite instead of Next.js.
- **Timing:** written on Dec 12, before the hackathon's Dec 14 start.

Details: [PROGRESS.md](PROGRESS.md).

## Roadmap

zkTLS key updates (no watcher trust) · GitHub via zkTLS · salt from WebAuthn PRF
(no salt service) · Apple, Microsoft, Twitch · ZK UltraHonk · watcher network on
independent hosts · stellar-wallets-kit module · audit.

## Prior art and credits

Sui zkLogin and Aptos Keyless (the model Sesame follows) · zkemail
[noir-jwt](https://github.com/zkemail/noir-jwt) (vendored) · Noir and Barretenberg
(Aztec) · OpenZeppelin `stellar-accounts` (smart account, verifiers, spending-limit
policy) · Stellar Smart Account Kit · the Soroban UltraHonk verifier (Nethermind's
UltraHonk work for Stellar).

License: Apache-2.0 (declared in `Cargo.toml`; a LICENSE file still has to be added). Vendored and copied code keeps its MIT licence: `circuits/vendor/jwt/LICENSE`, OpenZeppelin copies under `contracts/verifier_*` and `contracts/policy_spending_limit`.
