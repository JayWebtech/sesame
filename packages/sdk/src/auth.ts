/**
 * Signing Soroban auth entries for OpenZeppelin smart accounts (stellar-accounts 0.8).
 * External signers sign `sha256(xdr(AuthDigestPreimage{account, signature_payload,
 * context_rule_ids}))`, and the credential signature is an `AuthPayload` ScVal.
 */
import { Address, Keypair, authorizeEntry, hash, xdr } from "@stellar/stellar-sdk";
import { addr, bytes, entry, struct, u32, variant, vec } from "./scval.js";

export interface ExternalSigner {
  /** Verifier contract (webauthn or ed25519). */
  verifier: string;
  /** Public key bytes as stored in the context rule. */
  key: Uint8Array;
  /** Returns the signature bytes in the verifier's format. */
  sign(digest: Uint8Array): Promise<Uint8Array>;
}

export function authDigest(account: string, signaturePayload: Uint8Array, ruleIds: number[]): Uint8Array {
  const preimage = struct({
    account: addr(account),
    signature_payload: bytes(signaturePayload),
    context_rule_ids: vec(ruleIds.map(u32)),
  });
  return hash(preimage.toXdr());
}

// shortcut: one signer per payload (Sesame rules have exactly one signer); several
// signers need the map keys sorted in ScVal order.
export function authPayload(signer: ExternalSigner, signature: Uint8Array, ruleIds: number[]): xdr.ScVal {
  const signerKey = variant("External", addr(signer.verifier), bytes(signer.key));
  return struct({
    signers: xdr.ScVal.scvMap([entry(signerKey, bytes(signature))]),
    context_rule_ids: vec(ruleIds.map(u32)),
  });
}

/** Contexts `__check_auth` receives for an entry: the root and every nested invocation. */
export function countContexts(inv: xdr.SorobanAuthorizedInvocation): number {
  return 1 + inv.subInvocations.reduce((n, s) => n + countContexts(s), 0);
}

export function credentialAddress(e: xdr.SorobanAuthorizationEntry): string | null {
  const c = e.credentials;
  switch (c.type) {
    case "sorobanCredentialsAddress":
      return Address.fromScAddress(c.address.address).toString();
    case "sorobanCredentialsAddressV2":
      return Address.fromScAddress(c.addressV2.address).toString();
    case "sorobanCredentialsAddressWithDelegates":
      return Address.fromScAddress(c.addressWithDelegates.addressCredentials.address).toString();
    default:
      return null; // source-account credentials
  }
}

/** Signs `e` for smart account `account` under context rule `ruleId`. */
export function signAccountEntry(
  e: xdr.SorobanAuthorizationEntry,
  account: string,
  signer: ExternalSigner,
  ruleId: number,
  validUntilLedger: number,
  passphrase: string,
): Promise<xdr.SorobanAuthorizationEntry> {
  const ids = new Array<number>(countContexts(e.rootInvocation)).fill(ruleId);
  return authorizeEntry(
    e,
    async (_preimage: unknown, payload: Uint8Array) => {
      const sig = await signer.sign(authDigest(account, payload, ids));
      return { signatureScVal: authPayload(signer, sig, ids), address: account };
    },
    validUntilLedger,
    passphrase,
    account,
  );
}

/** Ed25519 session signer (the ephemeral key bound into the ZK proof's nonce). */
export function ed25519Signer(verifier: string, seed: Uint8Array): ExternalSigner & { keypair: Keypair } {
  const keypair = Keypair.fromRawEd25519Seed(seed);
  return {
    verifier,
    keypair,
    key: keypair.rawPublicKey(),
    sign: async (digest) => keypair.sign(digest),
  };
}
