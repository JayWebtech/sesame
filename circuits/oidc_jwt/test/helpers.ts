import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { Noir, type CompiledCircuit } from "@noir-lang/noir_js";
import { base64UrlDecode, computeNonce, randomField } from "@sesame-wallet/crypto-utils";

export const circuit = JSON.parse(
  readFileSync(new URL("../target/oidc_jwt.json", import.meta.url), "utf8"),
) as CompiledCircuit;

export const noir = new Noir(circuit);

export const TEST_ISS = "https://dev-oidc.sesame.local";
export const TEST_AUD = "sesame-wallet-dev";

export interface Issuer {
  privateKey: CryptoKey;
  n: string;
  kid: string;
}

export async function makeIssuer(kid = "test-key-1"): Promise<Issuer> {
  const { privateKey, publicKey } = await generateKeyPair("RS256", { modulusLength: 2048, extractable: true });
  const jwk = await exportJWK(publicKey);
  return { privateKey, n: jwk.n!, kid };
}

export function ephemeralKey(): Uint8Array {
  const { publicKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" });
  return base64UrlDecode(jwk.x!);
}

export interface TokenSetup {
  jwt: string;
  ephPubkey: Uint8Array;
  maxValidUntil: bigint;
  randomness: bigint;
  salt: bigint;
}

export async function makeToken(
  issuer: Issuer,
  claims: Partial<{ iss: string; aud: string; sub: string; extra: Record<string, unknown> }> = {},
): Promise<TokenSetup> {
  const ephPubkey = ephemeralKey();
  const maxValidUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const randomness = randomField();
  const nonce = await computeNonce(ephPubkey, maxValidUntil, randomness);
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({
    iss: claims.iss ?? TEST_ISS,
    azp: claims.aud ?? TEST_AUD,
    aud: claims.aud ?? TEST_AUD,
    sub: claims.sub ?? "test-user-alice",
    email: "alice@example.test",
    email_verified: true,
    nonce,
    name: "Alice Example",
    iat: now,
    exp: now + 3600,
    ...claims.extra,
  })
    .setProtectedHeader({ alg: "RS256", kid: issuer.kid, typ: "JWT" })
    .sign(issuer.privateKey);
  return { jwt, ephPubkey, maxValidUntil, randomness, salt: randomField() };
}
