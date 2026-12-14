# Identity providers

Sesame accepts any OpenID Connect provider that signs ID tokens with **RS256 /
RSA-2048 (e = 65537)** and can return the ID token to the browser with a caller
chosen `nonce`. Adding a provider means one entry in `packages/providers/src/index.ts`,
an issuer registration on-chain (`register_issuer`), and the provider's JWKS in the
watcher config.

## Discovery and JWKS check (measured)

`pnpm exec tsx scripts/check-providers.ts` fetches every real provider's discovery
document and JWKS and compares them with our config. Last run: **2026-12-12 08:34 UTC**.

| Provider | `issuer` (discovery) | Matches config | ID-token algs | Browser ID-token flow | Keys in JWKS | Status in Sesame |
|---|---|---|---|---|---|---|
| Google | `https://accounts.google.com` | issuer, jwks_uri, auth endpoint | RS256 | `id_token` | 2 × RSA-2048, e=AQAB | **working on the hosted demo** |
| Facebook | `https://www.facebook.com` | issuer, jwks_uri, auth endpoint* | RS256 | `id_token` (manual OIDC flow) | 2 × RSA-2048, e=AQAB | supported, **needs app id** |
| Apple | `https://appleid.apple.com` | issuer, jwks_uri, auth endpoint | RS256 | `code` only in discovery; `code id_token` with `response_mode=fragment` (allowed when no scope is requested) | 3 × RSA-2048, e=AQAB | **working on the hosted demo** (Services ID) |
| Microsoft (personal) | `https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0` | issuer, jwks_uri, auth endpoint | RS256 | `id_token` | 9 × RSA-2048, e=AQAB (no `alg` field) | stretch, needs client id |
| Twitch | `https://id.twitch.tv/oauth2` | issuer, jwks_uri, auth endpoint | RS256 | `id_token` | 1 × RSA-2048, e=AQAB | stretch, needs client id |
| Dev Test Issuer | `https://dev-oidc.sesame.local` | (local) | RS256 | `id_token` | 1 committed RSA-2048 key | **TEST ONLY**, enabled for the demo |

\* The check found our Facebook config pointing at the versioned `v21.0/dialog/oauth`
URL; it now uses the discovery document's `https://facebook.com/dialog/oauth/`.

Google also documents the issuer without the scheme (`accounts.google.com`).
Sesame registers only the `https://` form on-chain, so a token with the bare form
fails the issuer-hash check. Real Google tokens from the browser flow use the
`https://` form (confirmed on the hosted demo).

## Real tokens

Google and Apple were tested by hand with real accounts on the hosted demo
(2026-12-14): their tokens were proven and accepted on-chain, so for them the nonce
is echoed, the token fits the circuit's limits, `aud` is a single string and `iss`
uses the `https://` form. Still unknown for Facebook, Microsoft and Twitch, which
have no client ids yet:

- whether `nonce` is echoed unchanged (Google and Facebook document that it is);
- real token length (the circuit accepts up to **1,536 bytes** of signed data,
  `iss` ≤ 93, `aud` ≤ 124, `sub` ≤ 93 bytes);
- `sub` format and stability;
- whether `aud` is a single string (the salt service and circuit reject arrays).

To verify: create an OAuth client, set `SESAME_GOOGLE_CLIENT_ID` (or the provider's
variable in `.env.example`), register the issuer with
`pnpm exec tsx --env-file=.env scripts/add-issuer.ts <provider>`, sign in
once in the wallet and check the Debug panel. Never commit captured tokens
(`*.jwt` and `real-tokens/` are gitignored).

## The Dev Test Issuer

`services/dev-oidc` is a real OIDC provider (discovery, JWKS, authorize page,
RS256 tokens) whose private key is **committed on purpose** in
`services/dev-oidc/keys/dev-test-key.json`. Anyone can mint tokens for any user, so:

- every screen marks it with a yellow **Test provider** tag;
- the wallet and dApp offer it only when no real provider is set up, or with
  `VITE_SHOW_TEST_PROVIDER=1`; a wallet already linked to it still lists the link;
- it must never be registered on mainnet (`SESAME_ENABLE_DEV_ISSUER=0`);
- on testnet it is how judges run the full flow without OAuth setup.

Its admin API (`/admin/rotate`, `/admin/sign-with`, `/admin/drop-oldest`, token
`dev-admin-token`) drives the key-rotation demo.
