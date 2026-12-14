// Unit tests with an in-memory registry double (test-only; production uses ChainRegistry).
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseJwks, type JwksSnapshot } from "../src/jwks.js";
import type { KeyRecord, Registry } from "../src/registry.js";
import { Watcher } from "../src/watcher.js";

const ISS = new Uint8Array(32).fill(1);
const rsa = (bits = 2048) => generateKeyPairSync("rsa", { modulusLength: bits }).publicKey.export({ format: "jwk" });

class MemRegistry implements Registry {
  keys = new Map<string, KeyRecord>();
  votes = new Map<string, Set<string>>();
  calls: string[] = [];
  constructor(readonly watcher: string, readonly threshold = 2) {}
  async getKids() { return [...this.keys.keys()]; }
  async getKey(_h: Uint8Array, kid: string) { return this.keys.get(kid); }
  async getVotes(_h: Uint8Array, kid: string, fp: Uint8Array) { return [...(this.votes.get(kid + fp.join()) ?? [])]; }
  async submitKey(_h: Uint8Array, kid: string, fp: Uint8Array) {
    this.calls.push(`submit:${kid}`);
    const v = this.votes.get(kid + fp.join()) ?? new Set();
    v.add(this.watcher);
    this.votes.set(kid + fp.join(), v);
    if (v.size >= this.threshold && !this.keys.has(kid)) this.keys.set(kid, { fingerprint: fp, status: "Pending" });
    return "tx";
  }
  async reportMissing(_h: Uint8Array, kid: string) { this.calls.push(`missing:${kid}`); return "tx"; }
}
const as = (reg: MemRegistry, watcher: string): Registry => ({
  watcher,
  getKids: () => reg.getKids(), getKey: (h, k) => reg.getKey(h, k), getVotes: (h, k, f) => reg.getVotes(h, k, f),
  submitKey: (h, k, f) => { const w = reg.watcher; (reg as { watcher: string }).watcher = watcher; const r = reg.submitKey(h, k, f); (reg as { watcher: string }).watcher = w; return r; },
  reportMissing: (h, k) => reg.reportMissing(h, k),
});
const fixed = (s: JwksSnapshot | Error) => async () => { if (s instanceof Error) throw s; return s; };
const issuer = { name: "dev", issuerHash: ISS, jwksUrl: "http://x" };

describe("parseJwks", () => {
  it("keeps RS256/2048/e=65537 keys and explains the rest", async () => {
    const good = { ...rsa(), kid: "a", alg: "RS256", use: "sig" };
    const noAlg = { ...rsa(), kid: "ms" }; // Microsoft publishes no alg
    const snap = await parseJwks([
      good, noAlg,
      { ...rsa(3072), kid: "big" },
      { ...rsa(), kid: "es", alg: "ES256" },
      { kty: "EC", kid: "ec" },
      { ...rsa(), kid: "enc", use: "enc" },
      { ...rsa() },
    ]);
    expect(snap.keys.map((k) => k.kid)).toEqual(["a", "ms"]);
    expect(snap.keys[0]!.fingerprint.length).toBe(32);
    expect(snap.skipped.map((s) => s.kid)).toEqual(["big", "es", "ec", "enc", undefined]);
  });
});

describe("Watcher", () => {
  it("two watchers reach quorum on a new key; repeat polls are no-ops", async () => {
    const snap = await parseJwks([{ ...rsa(), kid: "k1" }]);
    const reg = new MemRegistry("W1");
    const w1 = new Watcher(as(reg, "W1"), [issuer], () => {}, fixed(snap));
    const w2 = new Watcher(as(reg, "W2"), [issuer], () => {}, fixed(snap));
    await w1.pollAll();
    expect(reg.keys.has("k1")).toBe(false);
    await w2.pollAll();
    expect(reg.keys.get("k1")?.status).toBe("Pending");
    await w1.pollAll();
    await w2.pollAll();
    expect(reg.calls).toEqual(["submit:k1", "submit:k1"]);
  });

  it("reports a key that left the JWKS once, and not on fetch failure or empty JWKS", async () => {
    const reg = new MemRegistry("W1");
    reg.keys.set("old", { fingerprint: new Uint8Array(32), status: "Active" });
    const alerts: string[] = [];
    const alert = (e: string) => void alerts.push(e);
    await new Watcher(reg, [issuer], alert, fixed(new Error("timeout"))).pollAll();
    await new Watcher(reg, [issuer], alert, fixed({ keys: [], skipped: [] })).pollAll();
    expect(reg.calls).toEqual([]);
    expect(alerts).toEqual(["poll_failed", "jwks_empty"]);
    const snap = await parseJwks([{ ...rsa(), kid: "new" }]);
    const w = new Watcher(reg, [issuer], alert, fixed(snap));
    await w.pollAll();
    await w.pollAll();
    expect(reg.calls.filter((c) => c === "missing:old")).toHaveLength(1);
  });

  it("alerts on a fingerprint conflict and still records its vote", async () => {
    const reg = new MemRegistry("W1");
    reg.keys.set("k", { fingerprint: new Uint8Array(32).fill(9), status: "Active" });
    const alerts: string[] = [];
    await new Watcher(reg, [issuer], (e) => void alerts.push(e), fixed(await parseJwks([{ ...rsa(), kid: "k" }]))).pollAll();
    expect(alerts).toContain("key_conflict");
    expect(reg.calls).toEqual(["submit:k"]);
  });

  it("does not report retired keys", async () => {
    const reg = new MemRegistry("W1");
    reg.keys.set("gone", { fingerprint: new Uint8Array(32), status: "Retired" });
    await new Watcher(reg, [issuer], () => {}, fixed(await parseJwks([{ ...rsa(), kid: "x" }]))).pollAll();
    expect(reg.calls).toEqual(["submit:x"]);
  });
});
