export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
export const short = (s: string, n = 6) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
export const xlm = (stroops: bigint | string) => {
  const v = BigInt(stroops);
  const whole = v / 10_000_000n, frac = (v < 0n ? -v : v) % 10_000_000n;
  return `${whole}.${frac.toString().padStart(7, "0").slice(0, 2)}`;
};
export const parseXlm = (s: string): bigint => {
  const m = /^\s*(\d+)(?:\.(\d{1,7}))?\s*$/.exec(s);
  if (!m) throw new Error("Enter an amount like 2.5");
  return BigInt(m[1]!) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
};
