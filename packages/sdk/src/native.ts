import { scValToNative, type xdr } from "@stellar/stellar-sdk";

/** Like scValToNative, but maps with non-symbol keys become `[key, value][]`. */
export function native(v: xdr.ScVal): unknown {
  switch (v.type) {
    case "scvMap": {
      const entries = v.map ?? [];
      // an empty map is a Map<_, _> with no entries, never a struct (structs have fields)
      if (entries.length > 0 && entries.every((e) => e.key.type === "scvSymbol")) {
        return Object.fromEntries(entries.map((e) => [String(scValToNative(e.key)), native(e.val)]));
      }
      return entries.map((e) => [native(e.key), native(e.val)]);
    }
    case "scvVec":
      return (v.vec ?? []).map(native);
    default:
      return scValToNative(v);
  }
}
