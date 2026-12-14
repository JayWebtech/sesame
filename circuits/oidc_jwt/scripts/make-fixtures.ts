// Generates TEST-ONLY proof fixtures for the Soroban contract tests.
// Every fixture is signed by a throwaway RSA key of a *dev* issuer; nothing here is
// a real identity. Output: fixtures/<name>.{proof,pi,eph_sk} + fixtures/vk + manifest.json
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT } from "jose";
import { base64UrlDecode, buildCircuitInputs, computeNonce, toHex } from "@sesame-wallet/crypto-utils";
import { makeIssuer, noir, type Issuer } from "../test/helpers.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "fixtures");
mkdirSync(out, { recursive: true });
const bb = process.env.BB ?? join(process.env.HOME!, ".bb/bin/bb");
const tmp = mkdtempSync(join(tmpdir(), "sesame-fx-"));

/** Fixed reference time so contract tests can pin the ledger timestamp. */
export const T0 = 1_800_000_000n;

const issuerA = await makeIssuer("dev-a-1");
const issuerB = await makeIssuer("dev-b-1");
const ISS_A = "https://dev-oidc.sesame.local";
const ISS_B = "https://dev-oidc-2.sesame.local";
const SALT_ALICE_A = 0x0a11ce_a_5a17n;
const SALT_ALICE_B = 0x0a11ce_b_5a17n;

interface Spec { name: string; issuer: Issuer; iss: string; aud: string; sub: string; salt: bigint; validFor: bigint }
const specs: Spec[] = [
  { name: "alice_a_1", issuer: issuerA, iss: ISS_A, aud: "sesame-wallet-dev", sub: "alice", salt: SALT_ALICE_A, validFor: 3600n },
  { name: "alice_a_2", issuer: issuerA, iss: ISS_A, aud: "sesame-wallet-dev", sub: "alice", salt: SALT_ALICE_A, validFor: 3600n },
  { name: "alice_a_3", issuer: issuerA, iss: ISS_A, aud: "sesame-wallet-dev", sub: "alice", salt: SALT_ALICE_A, validFor: 3600n },
  { name: "alice_a_long", issuer: issuerA, iss: ISS_A, aud: "sesame-wallet-dev", sub: "alice", salt: SALT_ALICE_A, validFor: 40n * 86400n },
  { name: "alice_a_otheraud", issuer: issuerA, iss: ISS_A, aud: "evil-client", sub: "alice", salt: SALT_ALICE_A, validFor: 3600n },
  { name: "alice_b_1", issuer: issuerB, iss: ISS_B, aud: "sesame-wallet-dev-2", sub: "alice-b", salt: SALT_ALICE_B, validFor: 3600n },
  { name: "alice_b_2", issuer: issuerB, iss: ISS_B, aud: "sesame-wallet-dev-2", sub: "alice-b", salt: SALT_ALICE_B, validFor: 3600n },
  { name: "mallory_a_1", issuer: issuerA, iss: ISS_A, aud: "sesame-wallet-dev", sub: "mallory", salt: 0x3a11n, validFor: 3600n },
];

const manifest: Record<string, unknown> = { T0: T0.toString(), note: "TEST ONLY fixtures signed by throwaway dev-issuer keys" };
for (const s of specs) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const ephPub = base64UrlDecode(publicKey.export({ format: "jwk" }).x!);
  const ephSk = base64UrlDecode(privateKey.export({ format: "jwk" }).d!);
  const maxValidUntil = T0 + s.validFor;
  const randomness = BigInt(s.name.length) * 1_000_003n;
  const nonce = await computeNonce(ephPub, maxValidUntil, randomness);
  const jwt = await new SignJWT({ iss: s.iss, aud: s.aud, sub: s.sub, nonce, iat: Number(T0) - 10, exp: Number(T0) + 3600 })
    .setProtectedHeader({ alg: "RS256", kid: s.issuer.kid, typ: "JWT" })
    .sign(s.issuer.privateKey);
  const { inputs, publicInputs } = await buildCircuitInputs({ jwt, jwkN: s.issuer.n, salt: s.salt, ephPubkey: ephPub, maxValidUntil, randomness });
  const { witness } = await noir.execute(inputs);
  const dir = join(tmp, s.name);
  mkdirSync(dir);
  writeFileSync(join(dir, "w.gz"), witness);
  execFileSync(bb, ["prove", "--scheme", "ultra_honk", "--oracle_hash", "keccak", "--output_format", "bytes",
    "-b", join(root, "target/oidc_jwt.json"), "-w", join(dir, "w.gz"), "-o", dir], { stdio: "ignore" });
  execFileSync("cp", [join(dir, "proof"), join(out, `${s.name}.proof`)]);
  execFileSync("cp", [join(dir, "public_inputs"), join(out, `${s.name}.pi`)]);
  writeFileSync(join(out, `${s.name}.eph_sk`), ephSk);
  manifest[s.name] = { iss: s.iss, aud: s.aud, sub: s.sub, kid: s.issuer.kid, ephPub: toHex(ephPub), maxValidUntil: maxValidUntil.toString(),
    issuerHash: publicInputs.issuerHash.toString(16), fingerprint: publicInputs.jwkFingerprint.toString(16) };
  console.log(`fixture ${s.name} ok`);
}
execFileSync(bb, ["write_vk", "--scheme", "ultra_honk", "--oracle_hash", "keccak", "--output_format", "bytes",
  "-b", join(root, "target/oidc_jwt.json"), "-o", tmp], { stdio: "ignore" });
execFileSync("cp", [join(tmp, "vk"), join(out, "vk")]);
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log("wrote", out);
