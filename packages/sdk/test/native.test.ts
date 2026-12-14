import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { native } from "../src/native.js";

const map = (entries: Array<[xdr.ScVal, xdr.ScVal]>) => xdr.ScVal.scvMap(entries.map(([key, val]) => new xdr.ScMapEntry({ key, val })));
const key = (b: number) => xdr.ScVal.scvBytes(Buffer.alloc(32, b));

describe("native", () => {
  it("decodes a struct (symbol keys) as an object", () => {
    expect(native(map([[xdr.ScVal.scvSymbol("a"), nativeToScVal(1, { type: "u32" })]]))).toEqual({ a: 1 });
  });

  it("decodes a map with bytes keys as entries", () => {
    const out = native(map([[key(1), nativeToScVal(7, { type: "u32" })]])) as Array<[Uint8Array, number]>;
    expect(out).toHaveLength(1);
    expect(new Uint8Array(out[0]![0])).toEqual(new Uint8Array(32).fill(1));
    expect(out[0]![1]).toBe(7);
  });

  // an empty Map<BytesN<32>, _> (no linked identity, no session) is not a struct
  it("decodes an empty map as no entries, not as an object", () => {
    expect(native(map([]))).toEqual([]);
  });

  it("keeps an empty map inside a struct iterable", () => {
    const status = native(map([[xdr.ScVal.scvSymbol("identities"), map([])], [xdr.ScVal.scvSymbol("sessions"), map([])]])) as { identities: unknown[]; sessions: unknown[] };
    expect(status.identities.map((x) => x)).toEqual([]);
    expect(status.sessions).toHaveLength(0);
  });
});
