import { generateKeyPairSync } from "node:crypto";
import { homedir } from "node:os";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { base64UrlDecode, buildCircuitInputs, computeNonce } from "@sesame-wallet/crypto-utils";
import { loadProver } from "../src/prover.js";
import { createProverServer } from "../src/server.js";

const CIRCUIT = new URL("../../../circuits/oidc_jwt/target/oidc_jwt.json", import.meta.url).pathname;
let base = "", close = () => {};
let inputs: Record<string, unknown>;

beforeAll(async () => {
  const prover = await loadProver(CIRCUIT, `${homedir()}/.bb/bin/bb`);
  const s = createProverServer({ prover });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  close = () => s.close();
  const { privateKey, publicKey } = await generateKeyPair("RS256", { modulusLength: 2048 });
  const n = (await exportJWK(publicKey)).n!;
  const eph = base64UrlDecode(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!);
  const maxValidUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const nonce = await computeNonce(eph, maxValidUntil, 7n);
  const jwt = await new SignJWT({ nonce, sub: "alice", aud: "sesame-wallet-dev" }).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer("https://dev-oidc.sesame.local").setIssuedAt().setExpirationTime("1h").sign(privateKey);
  ({ inputs } = await buildCircuitInputs({ jwt, jwkN: n, salt: 5n, ephPubkey: eph, maxValidUntil, randomness: 7n }));
});
afterAll(() => close());

const prove = (body: unknown) => fetch(`${base}/prove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("prover-server", () => {
  it("proves valid inputs", async () => {
    const r = await prove({ inputs });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(Buffer.from(j.proof, "base64").length).toBe(14592);
    expect(Buffer.from(j.publicInputs, "base64").length).toBe(224);
  });
  it("rejects inputs that fail a constraint without echoing them", async () => {
    const r = await prove({ inputs: { ...inputs, salt: "0x06" } });
    expect(r.status).toBe(422);
    expect(JSON.stringify(await r.json())).not.toContain("eyJ");
  });
  it("rejects malformed bodies", async () => {
    expect((await prove({})).status).toBe(400);
    expect((await prove({ inputs: { ...inputs, extra: 1 } })).status).toBe(400);
    expect((await prove({ inputs: [] })).status).toBe(400);
  });
});
