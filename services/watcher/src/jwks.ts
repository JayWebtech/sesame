import { bigIntToBytes, initCrypto, jwkFingerprint, modulusFromJwkN } from "@sesame-wallet/crypto-utils";

export interface WatchedKey {
  kid: string;
  /** Poseidon2 fingerprint of the RSA modulus limbs (what the circuit exposes). */
  fingerprint: Uint8Array;
}

export interface JwksSnapshot {
  keys: WatchedKey[];
  skipped: Array<{ kid?: string; reason: string }>;
}

interface Jwk { kty?: string; kid?: string; alg?: string; use?: string; n?: string; e?: string }

/** Fetches a JWKS and keeps the keys the circuit can verify: RS256, RSA-2048, e = 65537. */
export async function fetchJwks(url: string, timeoutMs = 10_000): Promise<JwksSnapshot> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`JWKS ${url} returned HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  if (!Array.isArray(body.keys)) throw new Error(`JWKS ${url} has no keys array`);
  return parseJwks(body.keys);
}

export async function parseJwks(jwks: Jwk[]): Promise<JwksSnapshot> {
  await initCrypto();
  const out: JwksSnapshot = { keys: [], skipped: [] };
  for (const k of jwks) {
    const reason =
      !k.kid ? "no kid" :
      k.kty !== "RSA" ? `kty ${k.kty}` :
      k.alg !== undefined && k.alg !== "RS256" ? `alg ${k.alg}` :
      k.use !== undefined && k.use !== "sig" ? `use ${k.use}` :
      k.e !== "AQAB" ? "exponent is not 65537" :
      !k.n ? "no modulus" : undefined;
    if (reason) {
      out.skipped.push({ kid: k.kid, reason });
      continue;
    }
    try {
      modulusFromJwkN(k.n!);
    } catch {
      out.skipped.push({ kid: k.kid, reason: "modulus is not 2048 bits" });
      continue;
    }
    out.keys.push({ kid: k.kid!, fingerprint: bigIntToBytes(await jwkFingerprint(k.n!), 32) });
  }
  return out;
}
