import { createHmac } from "node:crypto";

/**
 * salt = first 31 bytes of HMAC-SHA256(master, "sesame-salt-v1" || lp(iss) || lp(aud) || lp(sub)),
 * so it is always a valid BN254 field element. Length prefixes make the encoding injective.
 */
export function deriveSalt(master: Uint8Array, iss: string, aud: string, sub: string): bigint {
  const h = createHmac("sha256", master).update("sesame-salt-v1");
  for (const part of [iss, aud, sub]) {
    const b = Buffer.from(part, "utf8");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(b.length);
    h.update(len).update(b);
  }
  return BigInt("0x" + h.digest().subarray(0, 31).toString("hex"));
}
