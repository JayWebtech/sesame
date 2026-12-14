import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, generateKeyPair } from "jose";
import { DEV_ISSUER } from "@sesame-wallet/providers";
import { createDevOidc, newDevKey } from "@sesame/dev-oidc/src/server.js";
import { createSaltService } from "../src/server.js";
import { deriveSalt } from "../src/salt.js";

const MASTER = new Uint8Array(32).fill(42);
let oidc: string, salt: string, issue: (p: { sub: string; aud: string; nonce: string }) => Promise<string>;
const closers: Array<() => void> = [];
const listen = async (s: import("node:http").Server) => {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  closers.push(() => s.close());
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  const dev = createDevOidc({ publicUrl: "http://127.0.0.1", keys: [await newDevKey()], clients: ["sesame-wallet-dev", "other-app"], redirectPrefixes: [], adminToken: "x", allowDirectIssue: true });
  oidc = await listen(dev.server);
  issue = dev.issue as typeof issue;
  salt = await listen(createSaltService({
    masterSecret: MASTER, perSubjectPerMinute: 3,
    issuers: [{ issuers: [DEV_ISSUER], jwksUrl: `${oidc}/jwks`, audiences: ["sesame-wallet-dev", "other-app"] }],
  }));
});
afterAll(() => closers.forEach((c) => c()));

const ask = (jwt: unknown) => fetch(`${salt}/salt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jwt }) });

describe("salt-service", () => {
  it("returns a stable salt plus the verifying key", async () => {
    const r1 = await (await ask(await issue({ sub: "alice", aud: "sesame-wallet-dev", nonce: "a" }))).json();
    const r2 = await (await ask(await issue({ sub: "alice", aud: "sesame-wallet-dev", nonce: "b" }))).json();
    expect(r1.salt).toBe(r2.salt);
    expect(BigInt(r1.salt)).toBe(deriveSalt(MASTER, DEV_ISSUER, "sesame-wallet-dev", "alice"));
    expect(BigInt(r1.salt) < 1n << 248n).toBe(true);
    expect(Buffer.from(r1.n, "base64url").length).toBe(256);
  });
  it("salt differs by subject and audience", async () => {
    const a = await (await ask(await issue({ sub: "bob", aud: "sesame-wallet-dev", nonce: "a" }))).json();
    const b = await (await ask(await issue({ sub: "bob", aud: "other-app", nonce: "a" }))).json();
    const c = await (await ask(await issue({ sub: "carol", aud: "sesame-wallet-dev", nonce: "a" }))).json();
    expect(new Set([a.salt, b.salt, c.salt]).size).toBe(3);
  });
  it("rejects a token signed by another key with the same kid", async () => {
    const good = await issue({ sub: "eve", aud: "sesame-wallet-dev", nonce: "a" });
    const kid = JSON.parse(Buffer.from(good.split(".")[0]!, "base64url").toString()).kid;
    const { privateKey } = await generateKeyPair("RS256", { modulusLength: 2048 });
    const forged = await new SignJWT({ sub: "eve", aud: "sesame-wallet-dev", nonce: "a" })
      .setProtectedHeader({ alg: "RS256", kid }).setIssuer(DEV_ISSUER).setIssuedAt().setExpirationTime("1h").sign(privateKey);
    expect((await ask(forged)).status).toBe(401);
  });
  it("rejects wrong audience, unknown issuer, malformed and oversized tokens", async () => {
    expect((await ask(await issue({ sub: "x", aud: "evil-client", nonce: "a" }))).status).toBe(401);
    const { privateKey } = await generateKeyPair("RS256", { modulusLength: 2048 });
    const other = await new SignJWT({ sub: "x", aud: "sesame-wallet-dev" }).setProtectedHeader({ alg: "RS256", kid: "k" })
      .setIssuer("https://evil.example").setIssuedAt().setExpirationTime("1h").sign(privateKey);
    expect((await ask(other)).status).toBe(400);
    expect((await ask("not.a.jwt")).status).toBe(400);
    expect((await ask(12)).status).toBe(400);
    expect((await ask("a".repeat(5000))).status).toBe(400);
  });
  it("rejects alg=none tokens", async () => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const t = `${enc({ alg: "none", kid: "dev-test-key-1" })}.${enc({ iss: DEV_ISSUER, sub: "x", aud: "sesame-wallet-dev", exp: 9e9 })}.`;
    expect([400, 401]).toContain((await ask(t)).status);
  });
  it("rate limits per subject", async () => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await ask(await issue({ sub: "spammer", aud: "sesame-wallet-dev", nonce: `${i}` }))).status);
    expect(codes).toContain(429);
  });
});
