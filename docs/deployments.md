# Deployments

## Stellar testnet (Protocol 30), deployed 2026-12-12

Source of truth: [`deployments/testnet.json`](../deployments/testnet.json) (the wallet,
SDK and services read it). Costs per transaction: [`deployments/testnet-costs.json`](../deployments/testnet-costs.json).

| Contract | ID | Deploy tx |
|---|---|---|
| `jwk_registry` | [`CBCFWPRHWWEXPFZY742YB7FPWVUYSNLZ5R4N7S2LZISXK6A4RIG36VWF`](https://stellar.expert/explorer/testnet/contract/CBCFWPRHWWEXPFZY742YB7FPWVUYSNLZ5R4N7S2LZISXK6A4RIG36VWF) | [`b4d9557f…`](https://stellar.expert/explorer/testnet/tx/b4d9557fc9b26e183e011c4600c42be8eac184737fb45d8b327f34f851a0914b) |
| `zk_verifier` (UltraHonk) | [`CCAZJ5ZI6ZKSODTVQ3SU6DIPL2TJ6I53ZN2LEPLPKEBJQWWODXTCBCDT`](https://stellar.expert/explorer/testnet/contract/CCAZJ5ZI6ZKSODTVQ3SU6DIPL2TJ6I53ZN2LEPLPKEBJQWWODXTCBCDT) | [`36f89304…`](https://stellar.expert/explorer/testnet/tx/36f89304db064188e2b3a94cfb2edd58fc7c75324fbeed23beb04f2f5f69b1d8) |
| `sesame_factory` | [`CDBITWXXSJ23WOSGLC3HTBVMY6JATBVIIR6VRH3CQM6OXGIJ7UESJPOS`](https://stellar.expert/explorer/testnet/contract/CDBITWXXSJ23WOSGLC3HTBVMY6JATBVIIR6VRH3CQM6OXGIJ7UESJPOS) | [`f9290cf5…`](https://stellar.expert/explorer/testnet/tx/f9290cf55bfc119b67691d1c0927cbf8cec200834b5dc3d3354e523d1937ba20) |
| WebAuthn verifier (OpenZeppelin) | [`CCHU3EHON2YC2NPFL6XVQZH46PF3FWS5J4LCAS7R65KUTUBZJ6UEBPYB`](https://stellar.expert/explorer/testnet/contract/CCHU3EHON2YC2NPFL6XVQZH46PF3FWS5J4LCAS7R65KUTUBZJ6UEBPYB) | [`278ebadf…`](https://stellar.expert/explorer/testnet/tx/278ebadfe76068fdf393c2945ee6cfb241ba4b18891768e1e74264fff69b26de) |
| Ed25519 verifier (OpenZeppelin) | [`CAD2QQDRMVJPMJ6YKUNQNAFD5G67CQLDRBFGN7BOH7UDN7RDXKV2RYYT`](https://stellar.expert/explorer/testnet/contract/CAD2QQDRMVJPMJ6YKUNQNAFD5G67CQLDRBFGN7BOH7UDN7RDXKV2RYYT) | [`4eb9f00a…`](https://stellar.expert/explorer/testnet/tx/4eb9f00a1792b35a14a674f012f3992af8b7bfdfbf9db7fcea67f85f215a52cc) |
| Spending-limit policy (OpenZeppelin) | [`CBZYEGVYXGWZT6OMAIE5YZ5WJJEAWV5FAVYMGEHMFRM77J746CSLYSRV`](https://stellar.expert/explorer/testnet/contract/CBZYEGVYXGWZT6OMAIE5YZ5WJJEAWV5FAVYMGEHMFRM77J746CSLYSRV) | [`5e154564…`](https://stellar.expert/explorer/testnet/tx/5e154564d360175b1576a9bf97610338602409e8aa64b48adbf383e4b43021bf) |
| Session token: native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | (built in) |

- Account template WASM hash: `968ca75bb92cb109d4a32a489f1409213af8ece3180ce88daaa91ea2fd353c16`
  (upload [`6c5a3dd7…`](https://stellar.expert/explorer/testnet/tx/6c5a3dd7588590544519ee90e9e452235a98d5a885e1a6319e8ce718897ef2d2),
  `set_account_template` [`ca8b7e41…`](https://stellar.expert/explorer/testnet/tx/ca8b7e41e39ebb7b5530ce044715d635c20a03fd9a367533298b8fd77fe31046)).
- Deployer / registry admin: `GDM27N4F62MCWAI3TERLLYUID5DJ7N2WZYLZ2O2MHJQRIWROT52USJQV` (a single key, not a multisig: see Limitations).
- Watchers (threshold 2 of 3, activation delay 300 s, retired-key grace 7 days):
  `GC6A5OKMHFYRKBOYAOPNEOE4ZI4Q3546XV6U3ITMCKBJNASFJTUAC2G2`,
  `GC3NXGBJZFOSSQZMJ4UA4DDOLTF5W77PDDGFE43AWLBDS3L23ZL7YYGN`,
  `GDH5I7LBQRINLIXS5HNPT4A7HA2YMPNCGIL3V6GL2OH6ZWGLYMBIQVME`.
- Relayer (fee payer): `GAXX5Q32TNINGFHVOHDJMGQRKY5YRGKFC7IVV53AVPBSSI5446OPA4QP`.
- Account config (demo values): sessions ≤ 24 h, session limit 100 XLM per 17,280
  ledgers (about 1 day), **recovery delay 120 s** (production: days), fast recovery with 2 approvals.
- Unused leftover from Spike B: `CAVRCJFR3PFRPGTMSYISES4MC2AGCHJ4PDTY53NZ4IJ5Z4K3YWUV3UWU` (first verifier deploy).

### Issuer and key setup

| Step | Tx |
|---|---|
| `register_issuer` Dev Test Issuer (hash `16cb0217…e570`, aud `sesame-wallet-dev`) | [`a2ead118…`](https://stellar.expert/explorer/testnet/tx/a2ead11863fd90431b379a58638899a449cda1d5d602bf9db4ef27227cfa3857) |
| Watcher vote 1 for `dev-test-key-1` | [`d657394d…`](https://stellar.expert/explorer/testnet/tx/d657394dd5802954990e66d619edc7f4cfd577fc6ea7bfdde382ffd79af17a4a) |
| Watcher vote 2 (key becomes Pending, active after 300 s) | [`fc8b822c…`](https://stellar.expert/explorer/testnet/tx/fc8b822cba8086689183d78b799013efccfcd3d6624e8c98f27e33d0eeb9a1bd) |

### Example user transactions (last E2E run)

Account [`CAUHK4GA7FCHXUQAYH3Y2VJ3FO45PJEVJLG4SIXW6CY2KZKAIM3T4FBN`](https://stellar.expert/explorer/testnet/contract/CAUHK4GA7FCHXUQAYH3Y2VJ3FO45PJEVJLG4SIXW6CY2KZKAIM3T4FBN); full log in [`deployments/e2e-last-run.json`](../deployments/e2e-last-run.json).

| Step | Tx |
|---|---|
| Create account (factory, relayed) | [`5a722af8…`](https://stellar.expert/explorer/testnet/tx/5a722af88139cbef65fb89f35a222ab6cd9025067ae5ae6adaaad257b40b0279) |
| Link provider (passkey + ZK proof) | [`76fd953e…`](https://stellar.expert/explorer/testnet/tx/76fd953ef63f62ae7b51fadf63b59a5574868e6150d625a7620580b226007bd4) |
| Activate session (ZK proof) | [`2547535c…`](https://stellar.expert/explorer/testnet/tx/2547535c8e02edaa11110eee80be276ff0e476d4c106493a9b4f9097a61fff6f) |
| Session payment, 1 XLM | [`8c356451…`](https://stellar.expert/explorer/testnet/tx/8c3564510f95b474c6493d3adc4ee9a6c173aad531a5069e8a120fed1f119a1d) |
| Start recovery (later cancelled) | [`e06af711…`](https://stellar.expert/explorer/testnet/tx/e06af711f79a09b5826c5861f7ed8170a42409daf92cc9be171eefc85f67cbbd) |
| Cancel recovery with passkey | [`c0337178…`](https://stellar.expert/explorer/testnet/tx/c03371781d981f3b005e1cfe240a85a6bf8e545d05bed3f25af7d22d0a032cac) |
| Start recovery | [`b87e8677…`](https://stellar.expert/explorer/testnet/tx/b87e867701998f768772f33cadba804426fbea944fcd65492cc8367ff6835822) |
| Finalize recovery (new passkey) | [`08e6ba4a…`](https://stellar.expert/explorer/testnet/tx/08e6ba4a6f8e59d5a697933b06a97a6b5574c33bedbdef839793037760c36262) |
| Add guardian with the new passkey | [`b8d929cf…`](https://stellar.expert/explorer/testnet/tx/b8d929cfaa40a892b2cf7bc8a8e167a0dd427694acc99e1823efcee31a83f238) |
| Passkey payment, 2 XLM | [`5f270e40…`](https://stellar.expert/explorer/testnet/tx/5f270e40b26d09c48a2d9393a35d28f2d9cf1ad4b014d5399b8c0f481a2d56d1) |

## Hosted demo (Railway)

Live at https://sesame-production-54071bc8.up.railway.app (wallet) and `/dapp/` (demo dApp), deployed 2026-12-14.

One Railway service builds the repo's `Dockerfile`. When `SESAME_PUBLIC_URL` or
Railway's `RAILWAY_PUBLIC_DOMAIN` is set, the container runs `scripts/serve.sh`:

- builds the wallet and dApp for the public URL;
- creates the relayer key and salt secret on first start, in the volume at `/data`,
  and funds the relayer from Friendbot;
- starts the services on localhost and Caddy (`scripts/Caddyfile`) on `PORT`:
  wallet at `/` (cross-origin isolated), dApp at `/dapp/`, and
  `/api/oidc`, `/api/salt`, `/api/prover`, `/api/relayer`.

Setup commands are in the README ("Live demo"). For a custom domain:

```bash
railway domain sesame.example.com --port 8080   # then add the DNS record it prints
railway variables --set SESAME_PUBLIC_URL=https://sesame.example.com
```

The apps are built for one URL. After a domain change, set `SESAME_PUBLIC_URL`;
setting the variable redeploys the service. Keep the volume: a new salt secret
gives every user a new, empty wallet address.

## Operator duties

- **Account code TTL.** Accounts extend only their own instance entry (extending
  the shared 63 KB code entry from a user call cost about 34 XLM, measured).
  The operator keeps the template alive:
  `stellar contract extend --wasm-hash 968ca75bb92cb109d4a32a489f1409213af8ece3180ce88daaa91ea2fd353c16 --ledgers-to-extend 3110400 --network testnet --source <operator>`.
  Do the same for the other contracts' code (IDs above) before their TTL ends.
- **Watchers.** Keys must stay registered on-chain; run each on a different host
  (`services/watcher`, `WATCHER_SECRET`). Today all three run from one machine (see Limitations).
- **Template upgrades.** `pnpm exec tsx scripts/upgrade-account-template.ts` uploads a
  new account WASM and points the factory at it. Existing accounts keep their code.

## Redeploying

```bash
pnpm deploy:testnet
```

Builds every contract, deploys it with the keys in `.env.testnet.local` (created if missing),
registers the issuers for every provider with a client id, runs the watchers once
and rewrites `deployments/testnet.json`.
