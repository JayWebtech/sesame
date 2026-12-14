/**
 * "Connect with Sesame": a dApp gets a spend-capped session on the user's Sesame
 * wallet without any OAuth setup of its own.
 *
 * 1. `connect()` makes an ed25519 session key in the dApp, keeps its seed in this
 *    tab's sessionStorage and sends only the public key, expiry and randomness to
 *    the wallet's /connect page.
 * 2. The wallet signs the user in with a provider (the nonce commits to the dApp's
 *    key), proves it, and installs the session on the user's account.
 * 3. The wallet sends the user back with the account and rule id in the URL fragment.
 *    `completeConnect()` checks the state and confirms the session on-chain.
 *
 * The ID token never reaches the dApp, and the session seed never leaves it.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { FIELD_MODULUS, fromHex, randomField, toHex } from "@sesame-wallet/crypto-utils";
import { TESTNET, type Deployments } from "./config.js";
import { Sesame, type Ephemeral, type SecurityStatus } from "./sesame.js";
import type { WebSession } from "./web.js";

export const CONNECT_PATH = "/connect";
/** sessionStorage key of the pending request in the dApp's tab. */
export const CONNECT_KEY = "sesame-connect";
/** The account contract's hard cap on session length (MAX_SESSION_SECS_CAP). */
const MAX_SESSION_SECS = 7 * 86_400;
const MIN_SESSION_SECS = 60;

export interface ConnectRequest {
  /** ed25519 public key of the dApp's session key (32 bytes). */
  publicKey: Uint8Array;
  /** Unix seconds; the account's max_session_secs also caps it on-chain. */
  maxValidUntil: bigint;
  /** Field element bound into the sign-in nonce. */
  randomness: bigint;
  /** Where the wallet sends the user back; its origin is shown on the consent screen. */
  returnUrl: string;
  /** Random value the dApp checks on return. */
  state: string;
  /** Shown on the consent screen next to the origin; not verified. */
  appName?: string;
}

export interface ConnectResponse {
  state: string;
  account?: string;
  ruleId?: number;
  error?: string;
}

export interface ConnectOptions {
  /** The Sesame wallet, e.g. https://sesame-production-54071bc8.up.railway.app */
  walletUrl: string;
  /** Session length; default 1 hour. The account's max_session_secs caps it. */
  validForSecs?: number;
  /** Default: this page without its fragment. */
  returnUrl?: string;
  appName?: string;
}

const now = () => Math.floor(Date.now() / 1000);
const fail = (msg: string): never => {
  throw new Error(`Sesame connect: ${msg}`);
};

function checkReturnUrl(s: string): string {
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return fail("the return URL is not a valid URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) || u.hostname.endsWith(".localhost");
  if (!(u.protocol === "https:" || (u.protocol === "http:" && local))) fail("the return URL must use https (http only for localhost)");
  if (u.username || u.password) fail("the return URL must not carry credentials");
  u.hash = "";
  return u.toString();
}

function checkState(s: string | null): string {
  return s && /^[A-Za-z0-9_-]{16,128}$/.test(s) ? s : fail("missing or malformed state");
}

/** The wallet's /connect URL for a request. */
export function buildConnectUrl(walletUrl: string, r: ConnectRequest): string {
  const u = new URL(CONNECT_PATH, walletUrl);
  u.searchParams.set("v", "1");
  u.searchParams.set("pk", toHex(r.publicKey));
  u.searchParams.set("exp", r.maxValidUntil.toString());
  u.searchParams.set("r", r.randomness.toString());
  u.searchParams.set("return", r.returnUrl);
  u.searchParams.set("state", r.state);
  if (r.appName) u.searchParams.set("app", r.appName);
  return u.toString();
}

/** Validates a /connect URL (wallet side). Throws with a reason the wallet can show. */
export function parseConnectRequest(url: string, nowSecs = now()): ConnectRequest {
  const q = new URL(url).searchParams;
  const pk = q.get("pk") ?? "";
  if (!/^[0-9a-f]{64}$/.test(pk)) fail("the session key must be 32 bytes of lowercase hex");
  const exp = q.get("exp") ?? "";
  if (!/^\d{1,12}$/.test(exp)) fail("the expiry must be a Unix time in seconds");
  const maxValidUntil = BigInt(exp);
  if (maxValidUntil < BigInt(nowSecs + MIN_SESSION_SECS) || maxValidUntil > BigInt(nowSecs + MAX_SESSION_SECS)) {
    fail("the expiry must be between 1 minute and 7 days from now");
  }
  const r = q.get("r") ?? "";
  if (!/^\d{1,80}$/.test(r) || BigInt(r) >= FIELD_MODULUS) fail("the randomness must be a field element");
  const app = q.get("app") ?? undefined;
  // no control or bidi characters, so the consent screen shows what it seems to
  if (app !== undefined && (app.length > 64 || /[\p{Cc}\p{Cf}]/u.test(app))) fail("the app name must be at most 64 plain characters");
  return {
    publicKey: fromHex(pk),
    maxValidUntil,
    randomness: BigInt(r),
    returnUrl: checkReturnUrl(q.get("return") ?? ""),
    state: checkState(q.get("state")),
    appName: app || undefined,
  };
}

/** Where the wallet sends the user back (wallet side). */
export function buildConnectResponse(r: ConnectRequest, result: { account: string; ruleId: number } | { error: string }): string {
  const f = new URLSearchParams({ sesame_state: r.state });
  if ("error" in result) f.set("sesame_error", result.error);
  else (f.set("sesame_account", result.account), f.set("sesame_rule", String(result.ruleId)));
  return `${checkReturnUrl(r.returnUrl)}#${f}`;
}

/** Reads a connect response from a URL fragment; undefined if there is none. */
export function parseConnectResponse(url: string): ConnectResponse | undefined {
  const f = new URLSearchParams(new URL(url).hash.slice(1));
  if (!f.has("sesame_state")) return undefined;
  const state = checkState(f.get("sesame_state"));
  const error = f.get("sesame_error");
  if (error !== null) return { state, error: error.slice(0, 200) };
  const account = f.get("sesame_account") ?? "";
  if (!/^C[A-Z2-7]{55}$/.test(account)) fail("the response has no valid account address");
  const rule = f.get("sesame_rule") ?? "";
  if (!/^\d{1,10}$/.test(rule)) fail("the response has no valid rule id");
  return { state, account, ruleId: Number(rule) };
}

/** Sends the user to the wallet to approve a session. Call `completeConnect` on the return page. */
export function connect(o: ConnectOptions): void {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const publicKey = Keypair.fromRawEd25519Seed(seed).rawPublicKey();
  const req: ConnectRequest = {
    publicKey,
    maxValidUntil: BigInt(now() + (o.validForSecs ?? 3600)),
    randomness: randomField(),
    returnUrl: o.returnUrl ?? location.origin + location.pathname + location.search,
    state: toHex(crypto.getRandomValues(new Uint8Array(16))),
    appName: o.appName,
  };
  sessionStorage.setItem(CONNECT_KEY, JSON.stringify({
    state: req.state, seed: toHex(seed), publicKey: toHex(publicKey), maxValidUntil: req.maxValidUntil.toString(), randomness: req.randomness.toString(),
  }));
  location.assign(buildConnectUrl(o.walletUrl, req));
}

/**
 * Finishes a connect on the page the wallet returned to. Returns undefined when the
 * URL is not a connect response; throws if the user cancelled, the response doesn't
 * match this tab's request, or the chain has no such session.
 */
export async function completeConnect(
  sesame: Pick<Sesame, "status">,
  o: { url?: string; storage?: Storage } = {},
): Promise<WebSession | undefined> {
  const res = parseConnectResponse(o.url ?? location.href);
  if (!res) return undefined;
  if (!o.url) history.replaceState(null, "", location.pathname + location.search); // drop the response from the address bar
  const storage = o.storage ?? sessionStorage;
  const raw = storage.getItem(CONNECT_KEY);
  storage.removeItem(CONNECT_KEY);
  const p = raw ? (JSON.parse(raw) as Record<string, string>) : undefined;
  if (!p || p.state !== res.state) fail("the response does not match a request from this tab");
  if (res.error) fail(`the wallet returned "${res.error}"`);
  const eph: Ephemeral = {
    seed: fromHex(p!.seed!), publicKey: fromHex(p!.publicKey!), maxValidUntil: BigInt(p!.maxValidUntil!), randomness: BigInt(p!.randomness!),
    nonce: "", // computed by the wallet; the dApp only signs with the seed
  };
  const st: SecurityStatus = await sesame.status(res.account!);
  const found = st.sessions.find(([k, v]) => toHex(k) === p!.publicKey && v.rule_id === res.ruleId);
  if (!found) fail("the account has no session for this key");
  return { account: res.account!, ruleId: res.ruleId!, eph, validUntil: Number(found![1].valid_until) };
}

/** What a Sesame wallet publishes at /sesame.json for dApps. */
export interface WalletManifest {
  version: 1;
  network: "testnet";
  rpcUrl?: string;
  deployments: Deployments;
  relayerUrl: string;
  saltUrl: string;
  proverUrl?: string;
}

/** A client for the network, contracts and services a Sesame wallet uses. */
export async function loadSesame(walletUrl: string): Promise<Sesame> {
  const res = await fetch(new URL("/sesame.json", walletUrl));
  if (!res.ok) fail(`could not load ${walletUrl}/sesame.json (HTTP ${res.status})`);
  const m = (await res.json()) as WalletManifest;
  if (m.version !== 1 || m.network !== "testnet") fail("unsupported wallet manifest");
  return new Sesame({
    network: { ...TESTNET, rpcUrl: m.rpcUrl ?? TESTNET.rpcUrl },
    deployments: m.deployments, relayerUrl: m.relayerUrl, saltUrl: m.saltUrl, proverUrl: m.proverUrl,
  });
}
