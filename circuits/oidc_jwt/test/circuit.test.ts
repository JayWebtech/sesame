import { beforeAll, describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  buildCircuitInputs,
  fieldToHex,
  jwkFingerprint,
  type NoirInputValue,
} from "@sesame-wallet/crypto-utils";
import { makeIssuer, makeToken, noir, type Issuer, type TokenSetup } from "./helpers.js";

type Inputs = Record<string, NoirInputValue>;

async function inputsFor(issuer: Issuer, t: TokenSetup, jwt = t.jwt): Promise<Inputs> {
  return (
    await buildCircuitInputs({
      jwt,
      jwkN: issuer.n,
      salt: t.salt,
      ephPubkey: t.ephPubkey,
      maxValidUntil: t.maxValidUntil,
      randomness: t.randomness,
    })
  ).inputs;
}

const expectReject = (inputs: Inputs) => expect(noir.execute(inputs)).rejects.toThrow();

describe("oidc_jwt circuit", () => {
  let issuer: Issuer;
  let other: Issuer;
  let token: TokenSetup;
  let valid: Inputs;

  beforeAll(async () => {
    issuer = await makeIssuer();
    other = await makeIssuer("other-key");
    token = await makeToken(issuer);
    valid = await inputsFor(issuer, token);
  });

  it("accepts a valid token (TS hashing == circuit hashing)", async () => {
    const t0 = performance.now();
    const { witness } = await noir.execute(valid);
    console.log(`witness generation: ${(performance.now() - t0).toFixed(0)} ms`);
    expect(witness.length).toBeGreaterThan(0);
  });

  it("accepts tokens with different claim order and extra claims", async () => {
    const t = await makeToken(issuer, { sub: "1234567890", extra: { picture: "https://example.test/" + "p".repeat(200) } });
    await noir.execute(await inputsFor(issuer, t));
  });

  it("rejects a tampered signature", async () => {
    const [h, p, s] = token.jwt.split(".") as [string, string, string];
    const sig = base64UrlDecode(s);
    sig[sig.length - 1]! ^= 1;
    const bad = { ...valid, signature_limbs: (await inputsFor(issuer, token, `${h}.${p}.${base64UrlEncode(sig)}`)).signature_limbs! };
    await expectReject(bad);
  });

  it("rejects a modified sub (payload no longer matches signature)", async () => {
    const [h, p, s] = token.jwt.split(".") as [string, string, string];
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(p)));
    payload.sub = "test-user-mallory";
    const forged = `${h}.${base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)))}.${s}`;
    await expectReject(await inputsFor(issuer, token, forged));
  });

  it("rejects a wrong issuer hash", async () => {
    await expectReject({ ...valid, issuer_hash: fieldToHex(12345n) });
  });

  it("rejects a wrong aud hash", async () => {
    await expectReject({ ...valid, aud_hash: fieldToHex(12345n) });
  });

  it("rejects a fingerprint for a different key", async () => {
    await expectReject({ ...valid, jwk_fingerprint: fieldToHex(await jwkFingerprint(other.n)) });
  });

  it("rejects a token verified under another key", async () => {
    await expectReject(await inputsFor(other, token));
  });

  it("rejects a wrong salt (address seed mismatch)", async () => {
    await expectReject({ ...valid, salt: fieldToHex(token.salt + 1n) });
  });

  it("rejects a nonce mismatch (different randomness)", async () => {
    await expectReject({ ...valid, jwt_randomness: fieldToHex(token.randomness + 1n) });
  });

  it("rejects a different ephemeral key", async () => {
    await expectReject({ ...valid, eph_pubkey_lo: fieldToHex(1n) });
  });

  it("rejects a different expiry", async () => {
    await expectReject({ ...valid, max_valid_until: (token.maxValidUntil + 1n).toString() });
  });

  it("rejects a decode offset that is not the payload start", async () => {
    await expectReject({ ...valid, base64_decode_offset: String(Number(valid.base64_decode_offset) + 4) });
  });

  it("rejects a token from another issuer string", async () => {
    const t = await makeToken(issuer, { iss: "https://accounts.google.com" });
    const inputs = await inputsFor(issuer, t);
    await noir.execute(inputs); // valid on its own
    await expectReject({ ...inputs, issuer_hash: valid.issuer_hash! });
  });
});
