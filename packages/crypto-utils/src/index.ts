/**
 * Shared cryptographic helpers for Sesame.
 *
 * Every function here MUST stay bit-for-bit identical to the Noir circuit in
 * `circuits/oidc_jwt/src/main.nr`. The cross-language tests in
 * `circuits/oidc_jwt/test` execute the circuit with values computed here.
 */
import { BarretenbergSync, Fr } from "@aztec/bb.js";

/** BN254 scalar field modulus. */
export const FIELD_MODULUS = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** Circuit size constants. Keep in sync with `circuits/oidc_jwt/src/main.nr`. */
export const CIRCUIT = {
  MAX_DATA_LENGTH: 1536,
  MAX_ISS_LENGTH: 93,
  MAX_AUD_LENGTH: 124,
  MAX_SUB_LENGTH: 93,
  NONCE_LENGTH: 64,
  RSA_LIMBS: 18,
  RSA_LIMB_BITS: 120,
  RSA_BITS: 2048,
} as const;

/** Number of public inputs and their order in the proof. */
export const PUBLIC_INPUT_NAMES = [
  "issuer_hash",
  "jwk_fingerprint",
  "aud_hash",
  "address_seed",
  "eph_pubkey_hi",
  "eph_pubkey_lo",
  "max_valid_until",
] as const;

let bbPromise: Promise<BarretenbergSync> | undefined;

/** Lazily initialise the bb.js WASM used for Poseidon2. Safe to call many times. */
export function initCrypto(): Promise<BarretenbergSync> {
  bbPromise ??= BarretenbergSync.initSingleton();
  return bbPromise;
}

/** Poseidon2 sponge hash over BN254 field elements (same as Noir `Poseidon2::hash(inputs, inputs.len())`). */
export async function poseidon2(inputs: readonly bigint[]): Promise<bigint> {
  const bb = await initCrypto();
  for (const x of inputs) {
    if (x < 0n || x >= FIELD_MODULUS) throw new Error("poseidon2 input out of field range");
  }
  const out = bb.poseidon2Hash(inputs.map((x) => new Fr(x)));
  return bytesToBigInt(out.toBuffer());
}

// ---------------------------------------------------------------- encoding

export function bytesToBigInt(bytes: Uint8Array): bigint {
  let x = 0n;
  for (const b of bytes) x = (x << 8n) | BigInt(b);
  return x;
}

export function bigIntToBytes(x: bigint, length: number): Uint8Array {
  if (x < 0n) throw new Error("negative bigint");
  const out = new Uint8Array(length);
  let v = x;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  if (v !== 0n) throw new Error(`bigint does not fit in ${length} bytes`);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error("invalid hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** A field element as a 0x-prefixed 32-byte hex string (the format Noir/bb use). */
export function fieldToHex(x: bigint): string {
  return "0x" + toHex(bigIntToBytes(x, 32));
}

export function base64UrlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const utf8 = new TextEncoder();

// ---------------------------------------------------------------- string hashing

/**
 * Packs bytes into big-endian 31-byte chunks, right-padded with zeros, so that
 * `maxLength / 31` chunks are always produced. Mirrors `pack_bytes` in the circuit.
 */
export function packBytes(bytes: Uint8Array, maxLength: number): bigint[] {
  if (maxLength % 31 !== 0) throw new Error("maxLength must be a multiple of 31");
  if (bytes.length > maxLength) throw new Error(`value longer than ${maxLength} bytes`);
  const chunks: bigint[] = [];
  for (let k = 0; k < maxLength / 31; k++) {
    let acc = 0n;
    for (let j = 0; j < 31; j++) {
      const idx = k * 31 + j;
      acc = (acc << 8n) | BigInt(idx < bytes.length ? bytes[idx]! : 0);
    }
    chunks.push(acc);
  }
  return chunks;
}

/** `Poseidon2([len, chunk_0, ..., chunk_k])` — the circuit's `hash_string`. */
export async function hashString(value: string, maxLength: number): Promise<bigint> {
  const bytes = utf8.encode(value);
  return poseidon2([BigInt(bytes.length), ...packBytes(bytes, maxLength)]);
}

export const issuerHash = (iss: string) => hashString(iss, CIRCUIT.MAX_ISS_LENGTH);
export const audHash = (aud: string) => hashString(aud, CIRCUIT.MAX_AUD_LENGTH);
export const subHash = (sub: string) => hashString(sub, CIRCUIT.MAX_SUB_LENGTH);

/** `address_seed = Poseidon2(sub_hash, aud_hash, salt)`. */
export async function addressSeed(sub: string, aud: string, salt: bigint): Promise<bigint> {
  return poseidon2([await subHash(sub), await audHash(aud), salt]);
}

// ---------------------------------------------------------------- RSA / JWK

/** Splits a non-negative bigint into `count` little-endian limbs of `bits` bits. */
export function splitLimbs(x: bigint, bits: number, count: number): bigint[] {
  const mask = (1n << BigInt(bits)) - 1n;
  const limbs: bigint[] = [];
  let v = x;
  for (let i = 0; i < count; i++) {
    limbs.push(v & mask);
    v >>= BigInt(bits);
  }
  if (v !== 0n) throw new Error("value does not fit in limbs");
  return limbs;
}

export function modulusFromJwkN(n: string): bigint {
  const m = bytesToBigInt(base64UrlDecode(n));
  if (m.toString(2).length !== CIRCUIT.RSA_BITS) throw new Error("only RSA-2048 keys are supported");
  return m;
}

export function modulusLimbs(modulus: bigint): bigint[] {
  return splitLimbs(modulus, CIRCUIT.RSA_LIMB_BITS, CIRCUIT.RSA_LIMBS);
}

/** Barrett reduction parameter required by noir-bignum: floor(2^(2*2048+4) / n). */
export function redcLimbs(modulus: bigint): bigint[] {
  const redc = (1n << BigInt(2 * CIRCUIT.RSA_BITS + 4)) / modulus;
  return splitLimbs(redc, CIRCUIT.RSA_LIMB_BITS, CIRCUIT.RSA_LIMBS);
}

/** `Poseidon2(modulus_limbs[0..18])` — identifies a JWK on-chain. Watchers and the circuit must agree. */
export async function jwkFingerprint(jwkN: string): Promise<bigint> {
  return poseidon2(modulusLimbs(modulusFromJwkN(jwkN)));
}

// ---------------------------------------------------------------- ephemeral key + nonce

/** Splits a 32-byte ed25519 public key into two 16-byte big-endian field elements (hi, lo). */
export function splitEphemeralPubkey(pubkey: Uint8Array): [bigint, bigint] {
  if (pubkey.length !== 32) throw new Error("ephemeral public key must be 32 bytes");
  return [bytesToBigInt(pubkey.subarray(0, 16)), bytesToBigInt(pubkey.subarray(16, 32))];
}

/**
 * The OIDC `nonce` committed to by the circuit:
 * `lowercase_hex(Poseidon2(eph_hi, eph_lo, max_valid_until, randomness))` (64 chars).
 */
export async function computeNonce(
  ephPubkey: Uint8Array,
  maxValidUntil: bigint,
  randomness: bigint,
): Promise<string> {
  const [hi, lo] = splitEphemeralPubkey(ephPubkey);
  const n = await poseidon2([hi, lo, maxValidUntil, randomness]);
  return toHex(bigIntToBytes(n, 32));
}

/** A uniformly random value below 2^248 (always a valid field element). */
export function randomField(): bigint {
  const b = new Uint8Array(31);
  crypto.getRandomValues(b);
  return bytesToBigInt(b);
}

// ---------------------------------------------------------------- circuit inputs

export interface JwtParts {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signedData: string;
  signature: Uint8Array;
}

export function parseJwt(jwt: string): JwtParts {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new Error("malformed JWT");
  const [h, p, s] = parts as [string, string, string];
  const dec = new TextDecoder();
  return {
    header: JSON.parse(dec.decode(base64UrlDecode(h))) as Record<string, unknown>,
    payload: JSON.parse(dec.decode(base64UrlDecode(p))) as Record<string, unknown>,
    signedData: `${h}.${p}`,
    signature: base64UrlDecode(s),
  };
}

export interface CircuitInputParams {
  jwt: string;
  /** RSA modulus `n` of the signing JWK (base64url). */
  jwkN: string;
  salt: bigint;
  ephPubkey: Uint8Array;
  maxValidUntil: bigint;
  randomness: bigint;
}

export interface PublicInputs {
  issuerHash: bigint;
  jwkFingerprint: bigint;
  audHash: bigint;
  addressSeed: bigint;
  ephPubkeyHi: bigint;
  ephPubkeyLo: bigint;
  maxValidUntil: bigint;
}

export type NoirInputValue = string | number | NoirInputValue[] | { [k: string]: NoirInputValue };

/** Ordered public inputs as the circuit exposes them. */
export function publicInputsArray(p: PublicInputs): bigint[] {
  return [p.issuerHash, p.jwkFingerprint, p.audHash, p.addressSeed, p.ephPubkeyHi, p.ephPubkeyLo, p.maxValidUntil];
}

export function publicInputsFromArray(a: readonly bigint[]): PublicInputs {
  if (a.length !== PUBLIC_INPUT_NAMES.length) throw new Error("wrong number of public inputs");
  const [issuerHash, jwkFingerprint, audHash, addressSeed, ephPubkeyHi, ephPubkeyLo, maxValidUntil] = a as [
    bigint, bigint, bigint, bigint, bigint, bigint, bigint,
  ];
  return { issuerHash, jwkFingerprint, audHash, addressSeed, ephPubkeyHi, ephPubkeyLo, maxValidUntil };
}

/**
 * Builds the full witness input map for `oidc_jwt` (noir_js / Prover.toml shape)
 * and the public inputs the proof will expose.
 */
export async function buildCircuitInputs(params: CircuitInputParams): Promise<{
  inputs: Record<string, NoirInputValue>;
  publicInputs: PublicInputs;
  claims: { iss: string; aud: string; sub: string; nonce: string };
}> {
  const { jwt, jwkN, salt, ephPubkey, maxValidUntil, randomness } = params;
  const { payload, signedData, signature } = parseJwt(jwt);
  const iss = payload.iss, aud = payload.aud, sub = payload.sub, nonce = payload.nonce;
  if (typeof iss !== "string" || typeof aud !== "string" || typeof sub !== "string" || typeof nonce !== "string") {
    throw new Error("JWT must carry string iss, aud, sub and nonce claims");
  }
  const expectedNonce = await computeNonce(ephPubkey, maxValidUntil, randomness);
  if (nonce !== expectedNonce) throw new Error("JWT nonce does not commit to this ephemeral key");

  const data = utf8.encode(signedData);
  if (data.length > CIRCUIT.MAX_DATA_LENGTH) {
    throw new Error(`JWT signed data is ${data.length} bytes; circuit max is ${CIRCUIT.MAX_DATA_LENGTH}`);
  }
  const storage = new Array<number>(CIRCUIT.MAX_DATA_LENGTH).fill(0);
  data.forEach((b, i) => (storage[i] = b));

  const modulus = modulusFromJwkN(jwkN);
  const sig = bytesToBigInt(signature);
  const [hi, lo] = splitEphemeralPubkey(ephPubkey);
  const publicInputs: PublicInputs = {
    issuerHash: await issuerHash(iss),
    jwkFingerprint: await poseidon2(modulusLimbs(modulus)),
    audHash: await audHash(aud),
    addressSeed: await addressSeed(sub, aud, salt),
    ephPubkeyHi: hi,
    ephPubkeyLo: lo,
    maxValidUntil,
  };
  const dec = (x: bigint) => x.toString();
  const inputs: Record<string, NoirInputValue> = {
    data: { storage: storage.map(String), len: String(data.length) },
    base64_decode_offset: String(signedData.indexOf(".") + 1),
    pubkey_modulus_limbs: modulusLimbs(modulus).map(dec),
    redc_params_limbs: redcLimbs(modulus).map(dec),
    signature_limbs: splitLimbs(sig, CIRCUIT.RSA_LIMB_BITS, CIRCUIT.RSA_LIMBS).map(dec),
    salt: fieldToHex(salt),
    jwt_randomness: fieldToHex(randomness),
    issuer_hash: fieldToHex(publicInputs.issuerHash),
    jwk_fingerprint: fieldToHex(publicInputs.jwkFingerprint),
    aud_hash: fieldToHex(publicInputs.audHash),
    address_seed: fieldToHex(publicInputs.addressSeed),
    eph_pubkey_hi: fieldToHex(hi),
    eph_pubkey_lo: fieldToHex(lo),
    max_valid_until: maxValidUntil.toString(),
  };
  return { inputs, publicInputs, claims: { iss, aud, sub, nonce } };
}

/** Serialises an input map as Prover.toml (for `nargo execute`). */
export function toProverToml(inputs: Record<string, NoirInputValue>): string {
  const lines: string[] = [];
  const tables: string[] = [];
  const val = (v: NoirInputValue): string =>
    Array.isArray(v) ? `[${v.map(val).join(", ")}]` : typeof v === "number" ? String(v) : JSON.stringify(v);
  for (const [k, v] of Object.entries(inputs)) {
    if (typeof v === "object" && !Array.isArray(v)) {
      tables.push(`[${k}]`, ...Object.entries(v).map(([kk, vv]) => `${kk} = ${val(vv)}`), "");
    } else {
      lines.push(`${k} = ${val(v)}`);
    }
  }
  return [...lines, "", ...tables].join("\n");
}
