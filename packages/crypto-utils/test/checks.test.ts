import { describe, expect, it } from "vitest";
import {
  bigIntToBytes, bytesToBigInt, fromHex, modulusFromJwkN, packBytes, parseJwt, poseidon2, FIELD_MODULUS,
  publicInputsFromArray, splitEphemeralPubkey, splitLimbs, toHex,
} from "../src/index.js";

describe("crypto-utils input checks", () => {
  it("round-trips bytes and hex", () => {
    const b = new Uint8Array([0, 1, 254, 255]);
    expect(fromHex(toHex(b))).toEqual(b);
    expect(bigIntToBytes(bytesToBigInt(b), 4)).toEqual(b);
  });
  it("rejects bad hex", () => {
    expect(() => fromHex("abc")).toThrow("invalid hex");
    expect(() => fromHex("zz")).toThrow("invalid hex");
  });
  it("rejects bigints that do not fit", () => {
    expect(() => bigIntToBytes(-1n, 4)).toThrow("negative");
    expect(() => bigIntToBytes(1n << 32n, 4)).toThrow("does not fit");
    expect(() => splitLimbs(1n << 240n, 120, 2)).toThrow("does not fit");
  });
  it("rejects over-long packed values and bad lengths", () => {
    expect(() => packBytes(new Uint8Array(32), 31)).toThrow("longer than 31");
    expect(() => packBytes(new Uint8Array(1), 30)).toThrow("multiple of 31");
  });
  it("rejects poseidon2 inputs outside the field", async () => {
    await expect(poseidon2([FIELD_MODULUS])).rejects.toThrow("out of field range");
  });
  it("rejects non-2048-bit RSA keys", () => {
    expect(() => modulusFromJwkN("AQAB")).toThrow("RSA-2048");
  });
  it("rejects wrong-size ephemeral keys and public input arrays", () => {
    expect(() => splitEphemeralPubkey(new Uint8Array(31))).toThrow("32 bytes");
    expect(() => publicInputsFromArray([1n, 2n])).toThrow("wrong number");
  });
  it("rejects malformed JWTs", () => {
    expect(() => parseJwt("a.b")).toThrow("malformed JWT");
  });
});
