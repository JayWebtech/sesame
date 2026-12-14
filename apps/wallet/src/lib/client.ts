/** Wires the SDK to this app: client, prover, signers, OAuth redirects. */
import { computeNonce } from "@sesame-wallet/crypto-utils";
import { buildAuthUrl, type ProviderId } from "@sesame-wallet/providers";
import { createBrowserProver } from "@sesame/prover-web";
import {
  ContractCallError, Sesame, createPasskey, explainError, newEphemeral, passkeySigner,
  type ConnectRequest, type Ephemeral, type LoginProof, type RelayResult, type Signing,
} from "@sesame-wallet/sdk";
import { deployments, network, proverMode, providerViews, urls } from "./config.js";
import { fromHex, toHex } from "./hex.js";
import { addActivity, getState, setState, type StoredPasskey, type StoredSession } from "./store.js";

export const sesame = new Sesame({ network, deployments, relayerUrl: urls.relayer, saltUrl: urls.salt, proverUrl: urls.prover });
/** Where the prover's progress goes while `proveLogin` runs. */
let proverStatus: ((s: string) => void) | undefined;
export const prover = createBrowserProver({ circuitUrl: "/circuit/oidc_jwt.json", serverUrl: urls.prover, mode: proverMode, onStatus: (s) => proverStatus?.(s) });

export const SESSION_SECS = 8 * 3600;
export const LOGIN_SECS = 3600;

// ------------------------------------------------------------------ passkeys

export async function newPasskey(label: string): Promise<StoredPasskey> {
  const p = await createPasskey(label);
  return { credentialId: toHex(p.credentialId), publicKey: toHex(p.publicKey) };
}
/** Asks for the remembered wallet's passkey, then reopens that wallet on this device. */
export async function unlockWithPasskey(): Promise<void> {
  const r = getState().remembered;
  if (!r) throw new Error("No wallet is remembered on this device.");
  await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: "public-key", id: fromHex(r.passkey.credentialId) as Uint8Array<ArrayBuffer> }],
      userVerification: "required",
    },
  });
  setState({ account: r.account, passkey: r.passkey, remembered: undefined });
}
export const signerOf = (p: StoredPasskey) =>
  passkeySigner(deployments.contracts.webauthnVerifier, { credentialId: fromHex(p.credentialId), publicKey: fromHex(p.publicKey) });

export async function owner(): Promise<Signing> {
  const { account, passkey } = getState();
  if (!account || !passkey) throw new Error("This device has no passkey for the wallet. Use Recovery to add one.");
  return { account, signer: signerOf(passkey), ruleId: await sesame.adminRuleId(account) };
}

// ------------------------------------------------------------------ errors and activity

export function friendlyError(e: unknown): string {
  const err = e as Error & { code?: number; name?: string };
  if (err?.name === "NotAllowedError") return "The passkey prompt was dismissed. Try again when you're ready.";
  const code = err instanceof ContractCallError || typeof err?.code === "number" ? err.code : undefined;
  return explainError(code, err?.message ?? "") ?? err?.message ?? String(e);
}

export async function tracked<T extends RelayResult>(label: string, run: () => Promise<T>, amount?: string): Promise<T> {
  try {
    const r = await run();
    addActivity({ label, hash: r.hash, ok: true, resourceFee: r.resourceFee, cpuInsns: r.cpuInsns, amount });
    return r;
  } catch (e) {
    addActivity({ label, ok: false, error: friendlyError(e) });
    throw e;
  }
}

// ------------------------------------------------------------------ social login (redirect flow)

export type Intent = "signin" | "link" | "recover" | "approve" | "cancel" | "connect";

interface PendingLogin {
  state: string;
  provider: ProviderId;
  intent: Intent;
  eph: { seed: string; publicKey: string; maxValidUntil: string; randomness: string; nonce: string };
  account?: string;
  /** For "connect": the dApp's /connect URL, validated again on return. */
  connect?: string;
}
const PENDING = "sesame-pending-login";

function redirectToProvider(pending: Omit<PendingLogin, "state">) {
  const view = providerViews().find((p) => p.config.id === pending.provider);
  if (!view || view.state !== "ready" || !view.clientId) throw new Error(`${view?.config.displayName ?? pending.provider} is not configured for this deployment.`);
  const state = toHex(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(PENDING, JSON.stringify({ ...pending, state }));
  location.assign(buildAuthUrl(view.config, { clientId: view.clientId, redirectUri: `${location.origin}/callback`, nonce: pending.eph.nonce, state }));
}

export async function startLogin(provider: ProviderId, intent: Intent, account?: string) {
  const eph = await newEphemeral(intent === "signin" ? SESSION_SECS : LOGIN_SECS);
  redirectToProvider({
    provider, intent, account,
    eph: { seed: toHex(eph.seed), publicKey: toHex(eph.publicKey), maxValidUntil: eph.maxValidUntil.toString(), randomness: eph.randomness.toString(), nonce: eph.nonce },
  });
}

/** Signs in for a dApp: the nonce commits to the dApp's session key, whose seed this wallet never sees. */
export async function startConnect(provider: ProviderId, req: ConnectRequest, requestUrl: string) {
  const nonce = await computeNonce(req.publicKey, req.maxValidUntil, req.randomness);
  redirectToProvider({
    provider, intent: "connect", connect: requestUrl,
    eph: { seed: "", publicKey: toHex(req.publicKey), maxValidUntil: req.maxValidUntil.toString(), randomness: req.randomness.toString(), nonce },
  });
}

/** sessionStorage key of a connect request the user left to create a wallet first. */
export const CONNECT_RESUME = "sesame-connect-resume";

export function takePendingLogin(idTokenState: string | undefined): (PendingLogin & { ephemeral: Ephemeral }) | undefined {
  const raw = sessionStorage.getItem(PENDING);
  if (!raw) return undefined;
  const p = JSON.parse(raw) as PendingLogin;
  if (p.state !== idTokenState) throw new Error("This sign-in response does not match the request (state mismatch). Start again.");
  sessionStorage.removeItem(PENDING);
  return {
    ...p,
    ephemeral: {
      seed: fromHex(p.eph.seed), publicKey: fromHex(p.eph.publicKey), maxValidUntil: BigInt(p.eph.maxValidUntil),
      randomness: BigInt(p.eph.randomness), nonce: p.eph.nonce,
    },
  };
}

/** Salt, circuit inputs and proof (browser first, server fallback); logs timing for the debug panel. */
export async function proveLogin(jwt: string, eph: Ephemeral, provider: ProviderId, onStatus: (s: string) => void): Promise<LoginProof> {
  onStatus("Getting your private salt…");
  let via: "browser" | "server" = "browser", ms = 0;
  proverStatus = onStatus;
  const lp = await sesame.proveLogin(jwt, eph, async (inputs) => {
    const r = await prover.prove(inputs);
    via = r.via;
    ms = r.ms;
    return r;
  }).finally(() => (proverStatus = undefined));
  const pi = Array.from({ length: 7 }, (_, i) => toHex(lp.publicInputs.slice(i * 32, i * 32 + 32)));
  setState((s) => ({ proofs: [{ via, ms: Math.round(ms), bytes: lp.proof.length, at: Date.now(), publicInputs: pi, provider }, ...s.proofs].slice(0, 20) }));
  return lp;
}

export function storeSession(lp: LoginProof, ruleId: number, provider: ProviderId) {
  const s: StoredSession = {
    ephSeed: toHex(lp.eph.seed), ephPub: toHex(lp.eph.publicKey), maxValidUntil: lp.eph.maxValidUntil.toString(),
    randomness: lp.eph.randomness.toString(), nonce: lp.eph.nonce, ruleId, provider, issuerHash: toHex(lp.issuerHash), createdAt: Date.now(),
  };
  setState((st) => ({ sessions: [s, ...st.sessions.filter((x) => Number(x.maxValidUntil) * 1000 > Date.now())] }));
}

export function sessionEphemeral(s: StoredSession): Ephemeral {
  return { seed: fromHex(s.ephSeed), publicKey: fromHex(s.ephPub), maxValidUntil: BigInt(s.maxValidUntil), randomness: BigInt(s.randomness), nonce: s.nonce };
}

/** The newest unexpired session on this device. */
export function activeSession(): StoredSession | undefined {
  return getState().sessions.find((s) => Number(s.maxValidUntil) * 1000 > Date.now() + 30_000);
}
