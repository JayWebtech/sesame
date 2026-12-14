/** Minimal ScVal builders matching soroban-sdk `#[contracttype]` encoding. */
import { Address, xdr } from "@stellar/stellar-sdk";

export const sym = (s: string) => xdr.ScVal.scvSymbol(s);
export const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
export const u32 = (n: number) => xdr.ScVal.scvU32(n);
export const u64 = (n: bigint) => xdr.ScVal.scvU64(n);
export const str = (s: string) => xdr.ScVal.scvString(s);
export const addr = (a: string) => new Address(a).toScVal();
export const vec = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);
export const entry = (key: xdr.ScVal, val: xdr.ScVal) => new xdr.ScMapEntry({ key, val });

/** A named-field struct: a map keyed by field-name symbols in sorted order. */
export function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => entry(sym(k), fields[k]!)));
}

/** An enum variant: `[Symbol(name), ...fields]`. */
export const variant = (name: string, ...fields: xdr.ScVal[]) => vec([sym(name), ...fields]);
