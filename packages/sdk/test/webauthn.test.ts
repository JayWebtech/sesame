import { createSign, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { derToRawLowS, spkiToUncompressed } from "../src/index.js";

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

describe("passkey signature conversion", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  it("DER -> raw low-S signatures still verify", () => {
    for (let i = 0; i < 20; i++) {
      const msg = Buffer.from(`message ${i}`);
      const der = createSign("sha256").update(msg).sign(privateKey);
      const raw = derToRawLowS(new Uint8Array(der));
      expect(raw.length).toBe(64);
      expect(BigInt("0x" + Buffer.from(raw.slice(32)).toString("hex")) <= N / 2n).toBe(true);
      const ok = createVerify("sha256").update(msg).verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, raw);
      expect(ok).toBe(true);
    }
  });
  it("rejects non-DER input", () => {
    expect(() => derToRawLowS(new Uint8Array([1, 2, 3]))).toThrow();
  });
  it("extracts the uncompressed point from SPKI", () => {
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pt = spkiToUncompressed(new Uint8Array(spki));
    const jwk = publicKey.export({ format: "jwk" });
    expect(pt[0]).toBe(4);
    expect(Buffer.from(pt.slice(1, 33)).toString("base64url")).toBe(jwk.x);
  });
});
