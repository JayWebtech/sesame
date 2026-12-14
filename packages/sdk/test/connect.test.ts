import { describe, expect, it } from "vitest";
import { FIELD_MODULUS } from "@sesame-wallet/crypto-utils";
import {
  CONNECT_KEY, buildConnectResponse, buildConnectUrl, completeConnect, parseConnectRequest, parseConnectResponse,
  type ConnectRequest, type SecurityStatus,
} from "../src/index.js";

const NOW = 1_800_000_000;
const ACCOUNT = "C" + "A".repeat(55);
const req = (over: Partial<ConnectRequest> = {}): ConnectRequest => ({
  publicKey: new Uint8Array(32).fill(7),
  maxValidUntil: BigInt(NOW + 3600),
  randomness: 12345n,
  returnUrl: "https://shop.example/checkout",
  state: "s".repeat(32),
  appName: "Example shop",
  ...over,
});
const roundTrip = (r: ConnectRequest) => parseConnectRequest(buildConnectUrl("https://wallet.example", r), NOW);
const withParam = (k: string, v: string) => {
  const u = new URL(buildConnectUrl("https://wallet.example", req()));
  u.searchParams.set(k, v);
  return u.toString();
};

describe("connect request", () => {
  it("round-trips through the wallet URL", () => {
    const r = roundTrip(req());
    expect(r.publicKey).toEqual(req().publicKey);
    expect(r.maxValidUntil).toBe(req().maxValidUntil);
    expect(r.randomness).toBe(12345n);
    expect(r.returnUrl).toBe("https://shop.example/checkout");
    expect(r.appName).toBe("Example shop");
    expect(new URL(buildConnectUrl("https://wallet.example/", req())).pathname).toBe("/connect");
  });
  it("drops any fragment from the return URL", () => {
    expect(roundTrip(req({ returnUrl: "https://shop.example/a?x=1#old" })).returnUrl).toBe("https://shop.example/a?x=1");
  });
  it("allows http only for localhost", () => {
    expect(roundTrip(req({ returnUrl: "http://localhost:3001/" })).returnUrl).toBe("http://localhost:3001/");
    expect(roundTrip(req({ returnUrl: "http://127.0.0.1:5173/" })).returnUrl).toBe("http://127.0.0.1:5173/");
    expect(() => roundTrip(req({ returnUrl: "http://shop.example/" }))).toThrow(/https/);
  });
  it("rejects return URLs that are not web pages or carry credentials", () => {
    expect(() => roundTrip(req({ returnUrl: "javascript:alert(1)" }))).toThrow(/https/);
    expect(() => roundTrip(req({ returnUrl: "data:text/html,hi" }))).toThrow(/https/);
    expect(() => roundTrip(req({ returnUrl: "https://user:pw@shop.example/" }))).toThrow(/credentials/);
    expect(() => parseConnectRequest(withParam("return", "not a url"), NOW)).toThrow(/return URL/);
  });
  it("rejects a malformed session key", () => {
    expect(() => parseConnectRequest(withParam("pk", "ab".repeat(31)), NOW)).toThrow(/session key/);
    expect(() => parseConnectRequest(withParam("pk", "zz".repeat(32)), NOW)).toThrow(/session key/);
  });
  it("rejects expiries in the past, too soon or too far", () => {
    expect(() => roundTrip(req({ maxValidUntil: BigInt(NOW - 1) }))).toThrow(/expiry/);
    expect(() => roundTrip(req({ maxValidUntil: BigInt(NOW + 30) }))).toThrow(/expiry/);
    expect(() => roundTrip(req({ maxValidUntil: BigInt(NOW + 8 * 86_400) }))).toThrow(/expiry/);
    expect(() => parseConnectRequest(withParam("exp", "1e9"), NOW)).toThrow(/expiry/);
  });
  it("rejects randomness outside the field", () => {
    expect(() => roundTrip(req({ randomness: FIELD_MODULUS }))).toThrow(/randomness/);
    expect(() => parseConnectRequest(withParam("r", "-1"), NOW)).toThrow(/randomness/);
  });
  it("rejects a missing or odd state", () => {
    expect(() => roundTrip(req({ state: "short" }))).toThrow(/state/);
    expect(() => roundTrip(req({ state: "a b".repeat(10) }))).toThrow(/state/);
  });
  it("rejects app names with control characters or too long", () => {
    expect(() => roundTrip(req({ appName: "Shop‮evil" }))).toThrow(/app name/);
    expect(() => roundTrip(req({ appName: "x".repeat(65) }))).toThrow(/app name/);
    expect(roundTrip(req({ appName: undefined })).appName).toBeUndefined();
  });
});

describe("connect response", () => {
  it("round-trips a session and an error through the fragment", () => {
    const ok = parseConnectResponse(buildConnectResponse(req(), { account: ACCOUNT, ruleId: 4 }));
    expect(ok).toEqual({ state: req().state, account: ACCOUNT, ruleId: 4 });
    const err = parseConnectResponse(buildConnectResponse(req(), { error: "cancelled" }));
    expect(err).toEqual({ state: req().state, error: "cancelled" });
  });
  it("ignores URLs that are not a connect response", () => {
    expect(parseConnectResponse("https://shop.example/#section")).toBeUndefined();
  });
  it("rejects a malformed account or rule id", () => {
    expect(() => parseConnectResponse(`https://x/#sesame_state=${"s".repeat(32)}&sesame_account=GABC&sesame_rule=1`)).toThrow(/account/);
    expect(() => parseConnectResponse(`https://x/#sesame_state=${"s".repeat(32)}&sesame_account=${ACCOUNT}&sesame_rule=x`)).toThrow(/rule/);
  });
});

describe("completeConnect", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
  };
  const pending = (storage: Storage, state = req().state) =>
    storage.setItem(CONNECT_KEY, JSON.stringify({ state, seed: "01".repeat(32), publicKey: "07".repeat(32), maxValidUntil: String(NOW + 3600), randomness: "12345" }));
  const chain = (sessions: SecurityStatus["sessions"]) => ({ status: async () => ({ sessions }) as SecurityStatus });
  const okUrl = buildConnectResponse(req(), { account: ACCOUNT, ruleId: 4 });

  it("returns the session once the chain confirms it", async () => {
    const storage = memory();
    pending(storage);
    const s = await completeConnect(chain([[new Uint8Array(32).fill(7), { issuer_hash: new Uint8Array(32), valid_until: BigInt(NOW + 3000), rule_id: 4 }]]), { url: okUrl, storage });
    expect(s).toMatchObject({ account: ACCOUNT, ruleId: 4, validUntil: NOW + 3000 });
    expect(s!.eph.seed).toEqual(new Uint8Array(32).fill(1));
    expect(storage.getItem(CONNECT_KEY)).toBeNull();
  });
  it("returns undefined when the URL is not a connect response", async () => {
    expect(await completeConnect(chain([]), { url: "https://shop.example/", storage: memory() })).toBeUndefined();
  });
  it("rejects a response this tab did not ask for", async () => {
    const storage = memory();
    pending(storage, "t".repeat(32));
    await expect(completeConnect(chain([]), { url: okUrl, storage })).rejects.toThrow(/does not match/);
    await expect(completeConnect(chain([]), { url: okUrl, storage: memory() })).rejects.toThrow(/does not match/);
  });
  it("surfaces the wallet's error", async () => {
    const storage = memory();
    pending(storage);
    await expect(completeConnect(chain([]), { url: buildConnectResponse(req(), { error: "cancelled" }), storage })).rejects.toThrow(/cancelled/);
  });
  it("rejects a session the chain does not have", async () => {
    const storage = memory();
    pending(storage);
    const other = [[new Uint8Array(32).fill(9), { issuer_hash: new Uint8Array(32), valid_until: BigInt(NOW + 3000), rule_id: 4 }]] as SecurityStatus["sessions"];
    await expect(completeConnect(chain(other), { url: okUrl, storage })).rejects.toThrow(/no session/);
    pending(storage);
    const wrongRule = [[new Uint8Array(32).fill(7), { issuer_hash: new Uint8Array(32), valid_until: BigInt(NOW + 3000), rule_id: 5 }]] as SecurityStatus["sessions"];
    await expect(completeConnect(chain(wrongRule), { url: okUrl, storage })).rejects.toThrow(/no session/);
  });
});
