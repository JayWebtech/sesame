import { describe, expect, it } from "vitest";
import { DEV_ISSUER, PROVIDERS, buildAuthUrl, devProvider, parseAuthResponse, providerForIssuer } from "../src/index.js";

describe("providers", () => {
  it("builds an implicit-flow URL carrying the nonce", () => {
    const u = new URL(buildAuthUrl(PROVIDERS.google, { clientId: "cid", redirectUri: "http://localhost:3000/callback", nonce: "ab".repeat(32), state: "s1" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("response_type")).toBe("id_token");
    expect(u.searchParams.get("scope")).toBe("openid");
    expect(u.searchParams.get("nonce")).toBe("ab".repeat(32));
  });
  it("asks Apple for the ID token in the fragment, with no scope", () => {
    // Apple allows fragment only when no scope is requested, and its default (query) can't carry id_token
    const u = new URL(buildAuthUrl(PROVIDERS.apple, { clientId: "x", redirectUri: "https://r", nonce: "n", state: "s" }));
    expect(u.searchParams.get("response_mode")).toBe("fragment");
    expect(u.searchParams.get("response_type")).toBe("code id_token");
    expect(u.searchParams.has("scope")).toBe(false);
  });
  it("sends no response_mode to Google", () => {
    const u = new URL(buildAuthUrl(PROVIDERS.google, { clientId: "x", redirectUri: "https://r", nonce: "n", state: "s" }));
    expect(u.searchParams.has("response_mode")).toBe(false);
  });
  it("maps issuers back to providers", () => {
    expect(providerForIssuer("accounts.google.com")?.id).toBe("google");
    expect(providerForIssuer(DEV_ISSUER)?.id).toBe("dev");
    expect(providerForIssuer("https://evil.example")).toBeUndefined();
  });
  it("dev provider is flagged as test", () => {
    expect(devProvider("http://x:1/").jwksUrl).toBe("http://x:1/jwks");
    expect(devProvider().isTest).toBe(true);
    expect(Object.values(PROVIDERS).every((p) => !p.isTest)).toBe(true);
  });
  it("parses fragment responses", () => {
    expect(parseAuthResponse("http://localhost:3000/cb#id_token=a.b.c&state=s")).toEqual({ idToken: "a.b.c", state: "s", error: undefined });
    expect(parseAuthResponse("http://localhost:3000/cb?error=access_denied").error).toBe("access_denied");
  });
});

import { enabledProviders } from "../src/index.js";
describe("enabledProviders", () => {
  it("enables dev by default and others only with a client id", () => {
    expect(enabledProviders({}).map((e) => e.provider.id)).toEqual(["dev"]);
    const e = enabledProviders({ SESAME_GOOGLE_CLIENT_ID: "a.apps, b.apps", SESAME_ENABLE_DEV_ISSUER: "0" });
    expect(e.map((x) => x.provider.id)).toEqual(["google"]);
    expect(e[0]!.clientIds).toEqual(["a.apps", "b.apps"]);
  });
});
