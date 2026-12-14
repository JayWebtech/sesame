/**
 * Deploys the full Sesame stack to Stellar testnet and registers the Dev Test
 * Issuer's key through the real watcher code (2-of-3 quorum).
 *   pnpm deploy:testnet [--skip-build]
 * Optional env: SESAME_GOOGLE_CLIENT_ID, SESAME_FACEBOOK_APP_ID, ... (registers those issuers too)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Asset, Keypair, Operation, StrKey, nativeToScVal, type xdr } from "@stellar/stellar-sdk";
import { audHash, bigIntToBytes, initCrypto, issuerHash, toHex } from "@sesame-wallet/crypto-utils";
import { DEV_ISSUER, enabledProviders } from "@sesame-wallet/providers";
import { Chain, TESTNET, addr, bytes, str, struct, u32, u64, vec, type Deployments } from "@sesame-wallet/sdk";
import { parseJwks, fetchJwks } from "@sesame/watcher/src/jwks.js";
import { ChainRegistry } from "@sesame/watcher/src/registry.js";
import { Watcher } from "@sesame/watcher/src/watcher.js";
import { DEPLOYMENTS_FILE, ROOT, accountConfigScVal, ensureSecrets, friendbot } from "./lib.js";

const ACTIVATION_DELAY_SECS = 300; // testnet demo; use >= 24h on mainnet
const GRACE_PERIOD_SECS = 7 * 86400;
const THRESHOLD = 2;
const ACCOUNT_CONFIG = {
  maxSessionSecs: 86_400,
  recoveryDelaySecs: 120, // demo; 72h on mainnet
  sessionSpendLimit: 100_0000000n, // 100 XLM per period
  sessionPeriodLedgers: 17_280, // ~1 day
  fastRecoveryApprovals: 2,
};

await initCrypto();
const chain = new Chain(TESTNET);
const deployer = Keypair.fromSecret(execFileSync("stellar", ["keys", "show", process.env.DEPLOYER ?? "sesame-deployer"]).toString().trim());
const { relayer, watchers } = ensureSecrets({ watchers: true });
const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ msg, ...extra }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

for (const a of [deployer, relayer, ...watchers]) await friendbot(a.publicKey());
log("funded", { deployer: deployer.publicKey(), relayer: relayer.publicKey(), watchers: watchers.map((w) => w.publicKey()) });

if (!process.argv.includes("--skip-build")) execFileSync("stellar", ["contract", "build"], { cwd: ROOT, stdio: "inherit" });
const wasm = (name: string) => readFileSync(`${ROOT}target/wasm32v1-none/release/${name}.wasm`);

const costs: Record<string, unknown> = {};
async function upload(name: string): Promise<Uint8Array> {
  const r = await chain.submitOperation(deployer, Operation.uploadContractWasm({ wasm: wasm(name) }));
  costs[`upload ${name}`] = { hash: r.hash, resourceFee: r.resourceFee };
  return new Uint8Array(r.returnValue as Uint8Array);
}
async function deploy(name: string, constructorArgs: xdr.ScVal[] = []): Promise<string> {
  const wasmHash = await upload(name);
  const r = await chain.submitOperation(deployer, Operation.createCustomContract({ address: new Address(deployer.publicKey()), wasmHash, constructorArgs }));
  const id = String(r.returnValue);
  costs[`deploy ${name}`] = { hash: r.hash, resourceFee: r.resourceFee };
  log("deployed", { name, id, tx: r.hash });
  return id;
}

const webauthnVerifier = await deploy("verifier_webauthn");
const ed25519Verifier = await deploy("verifier_ed25519");
const spendingLimitPolicy = await deploy("policy_spending_limit");
const jwkRegistry = await deploy("jwk_registry", [
  addr(deployer.publicKey()), vec(watchers.map((w) => addr(w.publicKey()))), u32(THRESHOLD), u64(BigInt(ACTIVATION_DELAY_SECS)), u64(BigInt(GRACE_PERIOD_SECS)),
]);
const zkVerifier = await deploy("zk_verifier", [bytes(readFileSync(`${ROOT}circuits/oidc_jwt/fixtures/vk`))]);
const accountWasmHash = await upload("sesame_account");
const sessionToken = Asset.native().contractId(TESTNET.passphrase);
const refs = (identityIndex: string) => struct({
  webauthn_verifier: addr(webauthnVerifier), ed25519_verifier: addr(ed25519Verifier), spending_limit_policy: addr(spendingLimitPolicy),
  jwk_registry: addr(jwkRegistry), zk_verifier: addr(zkVerifier), identity_index: addr(identityIndex), session_token: addr(sessionToken),
});
const accountConfig = accountConfigScVal({ ...ACCOUNT_CONFIG, sessionSpendLimit: ACCOUNT_CONFIG.sessionSpendLimit.toString() });
// identity_index is overwritten by the factory constructor with the factory's own address
const factory = await deploy("sesame_factory", [addr(deployer.publicKey()), bytes(accountWasmHash), refs(deployer.publicKey()), accountConfig]);

// ---------------------------------------------------------------- issuers
const issuers: Deployments["issuers"] = [];
for (const { provider, clientIds } of enabledProviders(process.env)) {
  const iss = provider.issuers[0]!;
  const h = bigIntToBytes(await issuerHash(iss), 32);
  const auds = await Promise.all(clientIds.map(async (c) => bytes(bigIntToBytes(await audHash(c), 32))));
  const r = await chain.submit(deployer, jwkRegistry, "add_issuer", [bytes(h), str(provider.displayName), nativeToScVal(provider.isTest), vec(auds)]);
  issuers.push({ provider: provider.id, name: provider.displayName, iss, issuerHash: toHex(h), isTest: provider.isTest, auds: clientIds });
  log("issuer registered", { iss, tx: r.hash });
}

// ---------------------------------------------------------------- watchers: first sync
const devJwk = JSON.parse(readFileSync(`${ROOT}services/dev-oidc/keys/dev-test-key.json`, "utf8")).privateJwk;
const devPublic = { kty: devJwk.kty, kid: devJwk.kid, n: devJwk.n, e: devJwk.e, alg: "RS256", use: "sig" };
const readChain = new Chain(TESTNET, deployer.publicKey());
const watched = issuers.map((i) => ({ name: i.name, issuerHash: Buffer.from(i.issuerHash, "hex"), jwksUrl: i.iss === DEV_ISSUER ? "committed-dev-key" : enabledProviders(process.env).find((p) => p.provider.id === i.provider)!.provider.jwksUrl }));
// The Dev Test Issuer's JWKS is local (localhost:4000), so its single published key is read from the committed key file.
const jwks = (url: string) => (url === "committed-dev-key" ? parseJwks([devPublic]) : fetchJwks(url));
for (const w of watchers.slice(0, THRESHOLD)) {
  const watcher = new Watcher(new ChainRegistry(readChain, jwkRegistry, w), watched, (e, d) => log(`alert ${e}`, d), jwks);
  for (const r of await watcher.pollAll()) log("watcher poll", { watcher: w.publicKey(), ...r });
}

const deployments: Deployments = {
  network: "testnet",
  deployedAt: new Date().toISOString(),
  deployer: deployer.publicKey(),
  contracts: { jwkRegistry, zkVerifier, factory, webauthnVerifier, ed25519Verifier, spendingLimitPolicy, sessionToken },
  accountWasmHash: toHex(accountWasmHash),
  watchers: watchers.map((w) => w.publicKey()),
  threshold: THRESHOLD,
  activationDelaySecs: ACTIVATION_DELAY_SECS,
  gracePeriodSecs: GRACE_PERIOD_SECS,
  accountConfig: { ...ACCOUNT_CONFIG, sessionSpendLimit: ACCOUNT_CONFIG.sessionSpendLimit.toString() },
  issuers,
  readSource: relayer.publicKey(),
};
mkdirSync(`${ROOT}deployments`, { recursive: true });
writeFileSync(DEPLOYMENTS_FILE, JSON.stringify(deployments, null, 2) + "\n");
writeFileSync(`${ROOT}deployments/testnet-costs.json`, JSON.stringify(costs, null, 2) + "\n");
log("done", { file: DEPLOYMENTS_FILE, keyActivatesInSecs: ACTIVATION_DELAY_SECS, relayer: relayer.publicKey(), check: StrKey.isValidContract(factory) });
