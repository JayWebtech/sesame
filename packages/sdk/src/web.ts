/**
 * Browser sign-in for dApps: one redirect to the provider, then a limited
 * session on the user's existing Sesame wallet. The ephemeral key waits in
 * sessionStorage (this tab only) for the round trip.
 */
import { buildAuthUrl, parseAuthResponse, type ProviderConfig } from "@sesame-wallet/providers";
import { initCrypto } from "@sesame-wallet/crypto-utils";
import { fromB64, toB64 } from "./bytes.js";
import { newEphemeral, type Ephemeral, type Prove, type Sesame } from "./sesame.js";

const KEY = "sesame-sign-in";

export interface SignInOptions {
  provider: ProviderConfig;
  clientId: string;
  /** Must be allowed by the provider's OAuth client. Defaults to this page. */
  redirectUri?: string;
  /** Session lifetime; the account's max_session_secs caps it on-chain. */
  validForSecs?: number;
}

export interface WebSession {
  account: string;
  ruleId: number;
  eph: Ephemeral;
  /** Unix seconds after which the session key stops working. */
  validUntil: number;
}

/**
 * Starts loading the hashing code (bb.js WASM, a few MB) that `signInWithProvider`
 * needs for the nonce. Call it on page load so the sign-in click redirects at once.
 */
export function prepareSignIn(): Promise<void> {
  return initCrypto().then(() => undefined);
}

/** Sends the browser to the provider. Call `completeSignIn` on the page it returns to. */
export async function signInWithProvider(o: SignInOptions): Promise<void> {
  const eph = await newEphemeral(o.validForSecs ?? 3600);
  const state = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const redirectUri = o.redirectUri ?? location.origin + location.pathname;
  sessionStorage.setItem(KEY, JSON.stringify({
    state, seed: toB64(eph.seed), publicKey: toB64(eph.publicKey), maxValidUntil: String(eph.maxValidUntil), randomness: String(eph.randomness), nonce: eph.nonce,
  }));
  location.assign(buildAuthUrl(o.provider, { clientId: o.clientId, redirectUri, nonce: eph.nonce, state }));
}

/**
 * Finishes a redirect sign-in: proves the ID token, finds the wallet linked to
 * it and opens a session. Returns undefined when this URL is not a sign-in response.
 */
export async function completeSignIn(sesame: Sesame, opts: { url?: string; prove?: Prove } = {}): Promise<WebSession | undefined> {
  const { idToken, state, error } = parseAuthResponse(opts.url ?? location.href);
  if (!idToken && !error) return undefined;
  history.replaceState(null, "", location.pathname); // drop the token from the address bar
  const raw = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  if (error) throw new Error(`sign-in failed: ${error}`);
  const p = raw ? JSON.parse(raw) : undefined;
  if (!p || p.state !== state) throw new Error("sign-in response does not match a request from this tab");
  const eph: Ephemeral = { seed: fromB64(p.seed), publicKey: fromB64(p.publicKey), maxValidUntil: BigInt(p.maxValidUntil), randomness: BigInt(p.randomness), nonce: p.nonce };
  const lp = await sesame.proveLogin(idToken!, eph, opts.prove);
  const account = await sesame.lookup(lp.issuerHash, lp.addressSeed);
  if (!account) throw new Error("no Sesame wallet is linked to this sign-in");
  const { ruleId } = await sesame.activateSession(account, lp);
  return { account, ruleId, eph, validUntil: Number(eph.maxValidUntil) };
}
