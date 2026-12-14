import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { createLocalJWKSet, jwtVerify, decodeProtectedHeader, type JSONWebKeySet } from "jose";
import { DEV_ISSUER } from "@sesame-wallet/providers";
import { createDevOidc, newDevKey } from "../src/server.js";

let base = "";
let close: () => void;

beforeAll(async () => {
  const { server } = createDevOidc({
    publicUrl: "http://127.0.0.1",
    keys: [await newDevKey()],
    clients: ["sesame-wallet-dev"],
    redirectPrefixes: ["http://localhost:3000/"],
    adminToken: "t0k",
    allowDirectIssue: true,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const jwks = async () => (await (await fetch(`${base}/jwks`)).json()) as JSONWebKeySet;

describe("dev-oidc", () => {
  it("publishes discovery and RSA-2048 JWKS", async () => {
    const d = await (await fetch(`${base}/.well-known/openid-configuration`)).json();
    expect(d.issuer).toBe(DEV_ISSUER);
    const k = (await jwks()).keys[0]!;
    expect(k.kty).toBe("RSA");
    expect(k.d).toBeUndefined();
    expect(Buffer.from(k.n!, "base64url").length).toBe(256);
  });

  it("authorize flow redirects with a verifiable id_token carrying the nonce", async () => {
    const form = new URLSearchParams({ client_id: "sesame-wallet-dev", redirect_uri: "http://localhost:3000/callback", nonce: "n0nce", state: "st", sub: "test-user-alice" });
    const r = await fetch(`${base}/authorize`, { method: "POST", body: form, redirect: "manual" });
    expect(r.status).toBe(302);
    const frag = new URLSearchParams(new URL(r.headers.get("location")!).hash.slice(1));
    expect(frag.get("state")).toBe("st");
    const { payload } = await jwtVerify(frag.get("id_token")!, createLocalJWKSet(await jwks()), { issuer: DEV_ISSUER, audience: "sesame-wallet-dev" });
    expect(payload.sub).toBe("test-user-alice");
    expect(payload.nonce).toBe("n0nce");
  });

  it("rejects unknown clients and redirect URIs", async () => {
    const bad = (o: Record<string, string>) => fetch(`${base}/authorize?${new URLSearchParams({ client_id: "sesame-wallet-dev", redirect_uri: "http://localhost:3000/cb", response_type: "id_token", nonce: "n", ...o })}`);
    expect((await bad({})).status).toBe(200);
    expect((await bad({ client_id: "evil" })).status).toBe(400);
    expect((await bad({ redirect_uri: "https://evil.example/cb" })).status).toBe(400);
    expect((await bad({ nonce: "" })).status).toBe(400);
  });

  it("rotation requires the admin token and publishes both keys", async () => {
    expect((await fetch(`${base}/admin/rotate`, { method: "POST" })).status).toBe(401);
    const r = await fetch(`${base}/admin/rotate`, { method: "POST", headers: { "x-admin-token": "t0k" } });
    expect(r.status).toBe(200);
    const ks = (await jwks()).keys;
    expect(ks).toHaveLength(2);
    const kidOf = async () => decodeProtectedHeader((await (await fetch(`${base}/dev/issue`, { method: "POST", body: JSON.stringify({ sub: "x", aud: "sesame-wallet-dev", nonce: "n" }) })).json()).id_token).kid;
    // published first, still signing with the old key
    expect(await kidOf()).toBe(ks[0]!.kid);
    const admin = { "x-admin-token": "t0k" };
    expect((await fetch(`${base}/admin/drop-oldest`, { method: "POST", headers: admin })).status).toBe(409);
    expect((await fetch(`${base}/admin/sign-with`, { method: "POST", headers: admin, body: JSON.stringify({ kid: "nope" }) })).status).toBe(404);
    await fetch(`${base}/admin/sign-with`, { method: "POST", headers: admin, body: JSON.stringify({ kid: ks[1]!.kid }) });
    expect(await kidOf()).toBe(ks[1]!.kid);
    await fetch(`${base}/admin/drop-oldest`, { method: "POST", headers: admin });
    expect((await jwks()).keys.map((k) => k.kid)).toEqual([ks[1]!.kid]);
  });
});
