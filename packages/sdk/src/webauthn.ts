/** Browser passkey helpers producing what the OZ WebAuthn verifier expects. */
import type { ExternalSigner } from "./auth.js";
import { bytes, struct } from "./scval.js";

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

export interface Passkey {
  credentialId: Uint8Array;
  /** Uncompressed SEC1 point (65 bytes, 0x04 || x || y). */
  publicKey: Uint8Array;
}

function int32(b: Uint8Array): bigint {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  return n;
}
function be32(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--, n >>= 8n) out[i] = Number(n & 0xffn);
  return out;
}

/** DER ECDSA signature -> raw r||s with low-S (the Soroban host rejects high-S). */
export function derToRawLowS(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error("not a DER sequence");
  let o = 2;
  const read = () => {
    if (der[o] !== 0x02) throw new Error("bad DER integer");
    const len = der[o + 1]!;
    const v = der.subarray(o + 2, o + 2 + len);
    o += 2 + len;
    return int32(v);
  };
  const r = read();
  let s = read();
  if (s > P256_N / 2n) s = P256_N - s;
  const out = new Uint8Array(64);
  out.set(be32(r), 0);
  out.set(be32(s), 32);
  return out;
}

/** XDR of `WebAuthnSigData{signature, authenticator_data, client_data}`. */
export function webauthnSigData(rawSig: Uint8Array, authenticatorData: Uint8Array, clientDataJson: Uint8Array): Uint8Array {
  return struct({
    signature: bytes(rawSig),
    authenticator_data: bytes(authenticatorData),
    client_data: bytes(clientDataJson),
  }).toXdr();
}

/** P-256 SPKI DER ends with the 65-byte uncompressed point. */
export function spkiToUncompressed(spki: Uint8Array): Uint8Array {
  const pub = spki.slice(-65);
  if (pub[0] !== 0x04) throw new Error("expected an uncompressed P-256 key");
  return pub;
}

export async function createPasskey(userName: string, rpName = "Sesame"): Promise<Passkey> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: rpName },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: userName, displayName: userName },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      attestation: "none",
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("passkey creation cancelled");
  const spki = (cred.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki) throw new Error("authenticator did not return a public key");
  return { credentialId: new Uint8Array(cred.rawId), publicKey: spkiToUncompressed(new Uint8Array(spki)) };
}

export function passkeySigner(verifier: string, passkey: Passkey): ExternalSigner {
  return {
    verifier,
    key: passkey.publicKey,
    async sign(digest) {
      const cred = (await navigator.credentials.get({
        publicKey: {
          challenge: new Uint8Array(digest),
          allowCredentials: [{ type: "public-key", id: new Uint8Array(passkey.credentialId) }],
          userVerification: "required",
          timeout: 120_000,
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new Error("passkey signature cancelled");
      const r = cred.response as AuthenticatorAssertionResponse;
      return webauthnSigData(
        derToRawLowS(new Uint8Array(r.signature)),
        new Uint8Array(r.authenticatorData),
        new Uint8Array(r.clientDataJSON),
      );
    },
  };
}
