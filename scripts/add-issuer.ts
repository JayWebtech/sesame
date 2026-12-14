/**
 * Registers one real provider on the deployed jwk_registry (or updates its
 * allowed client ids), lets `threshold` watchers submit its current keys, and
 * records it in deployments/testnet.json. Keys become usable after the
 * activation delay. Needs the registry admin key (stellar keys: sesame-deployer)
 * and the watcher keys in .env.testnet.local.
 *   pnpm exec tsx --env-file=.env scripts/add-issuer.ts google
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { audHash, bigIntToBytes, initCrypto, issuerHash, toHex } from "@sesame-wallet/crypto-utils";
import { enabledProviders } from "@sesame-wallet/providers";
import { Chain, TESTNET, bytes, str, vec } from "@sesame-wallet/sdk";
import { fetchJwks } from "@sesame/watcher/src/jwks.js";
import { ChainRegistry } from "@sesame/watcher/src/registry.js";
import { Watcher } from "@sesame/watcher/src/watcher.js";
import { DEPLOYMENTS_FILE, loadDeployments, readSecrets } from "./lib.js";

const id = process.argv[2];
const e = enabledProviders(process.env).find((p) => p.provider.id === id);
if (!e || e.provider.isTest) throw new Error(`usage: add-issuer.ts <provider>; set its client id (e.g. SESAME_GOOGLE_CLIENT_ID) first`);
const watchers = (readSecrets().WATCHER_SECRETS ?? "").split(",").filter(Boolean).map((s) => Keypair.fromSecret(s));
const d = loadDeployments();
if (watchers.length < d.threshold) throw new Error(`need ${d.threshold} watcher keys in WATCHER_SECRETS`);

await initCrypto();
const admin = Keypair.fromSecret(execFileSync("stellar", ["keys", "show", process.env.DEPLOYER ?? "sesame-deployer"]).toString().trim());
const chain = new Chain(TESTNET, admin.publicKey());
const registry = d.contracts.jwkRegistry;
const iss = e.provider.issuers[0]!;
const h = bigIntToBytes(await issuerHash(iss), 32);
const auds = vec(await Promise.all(e.clientIds.map(async (c) => bytes(bigIntToBytes(await audHash(c), 32)))));

const existing = await chain.read(registry, "get_issuer", [bytes(h)]);
const r = existing
  ? await chain.submit(admin, registry, "set_allowed_auds", [bytes(h), auds])
  : await chain.submit(admin, registry, "add_issuer", [bytes(h), str(e.provider.displayName), nativeToScVal(false), auds]);
console.log(JSON.stringify({ msg: existing ? "client ids updated" : "issuer registered", iss, tx: r.hash }));

const watched = [{ name: e.provider.displayName, issuerHash: Buffer.from(h), jwksUrl: e.provider.jwksUrl }];
for (const w of watchers.slice(0, d.threshold)) {
  const watcher = new Watcher(new ChainRegistry(chain, registry, w), watched, (ev, data) => console.log(JSON.stringify({ alert: ev, ...data })), fetchJwks);
  for (const p of await watcher.pollAll()) console.log(JSON.stringify({ msg: "watcher poll", watcher: w.publicKey(), ...p }));
}

d.issuers = [...d.issuers.filter((i) => i.provider !== e.provider.id), { provider: e.provider.id, name: e.provider.displayName, iss, issuerHash: toHex(h), isTest: false, auds: e.clientIds }];
writeFileSync(DEPLOYMENTS_FILE, JSON.stringify(d, null, 2) + "\n");
console.log(JSON.stringify({ msg: `keys usable after ${d.activationDelaySecs} s`, deployments: DEPLOYMENTS_FILE }));
