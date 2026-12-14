/** Wallet state in localStorage. Ephemeral session keys live here too (demo trade-off, see README). */
import { useSyncExternalStore } from "react";
import type { ProviderId } from "@sesame-wallet/providers";

export interface StoredPasskey { credentialId: string; publicKey: string }
export interface StoredSession {
  ephSeed: string; ephPub: string; maxValidUntil: string; randomness: string; nonce: string;
  ruleId: number; provider: ProviderId; issuerHash: string; createdAt: number;
}
export interface Activity { label: string; hash?: string; at: number; ok: boolean; error?: string; resourceFee?: string; cpuInsns?: number; amount?: string }
export interface ProofLog { via: "browser" | "server"; ms: number; bytes: number; at: number; publicInputs: string[]; provider: ProviderId }
export type PasskeyHome = "unknown" | "icloud" | "google" | "microsoft" | "password-manager" | "security-key";

export interface WalletState {
  account?: string;
  passkey?: StoredPasskey;
  /** Passkey created for a recovery that has not been finalized yet. */
  recoveryPasskey?: StoredPasskey;
  sessions: StoredSession[];
  activity: Activity[];
  proofs: ProofLog[];
  passkeyHome: PasskeyHome;
  saltBackedUp: boolean;
  /** Salts seen while linking, kept only until the user downloads the recovery kit. */
  saltKit: Array<{ provider: ProviderId; iss: string; aud: string; salt: string }>;
  debug: boolean;
  /** Wallet this browser logged out of, kept so its passkey can unlock it again. */
  remembered?: { account: string; passkey: StoredPasskey };
}

const KEY = "sesame-wallet-v1";
const initial: WalletState = { sessions: [], activity: [], proofs: [], passkeyHome: "unknown", saltBackedUp: false, saltKit: [], debug: false };
let state: WalletState = { ...initial, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<WalletState>) };
const listeners = new Set<() => void>();

export function getState() {
  return state;
}
export function setState(patch: Partial<WalletState> | ((s: WalletState) => Partial<WalletState>)) {
  replaceState({ ...state, ...(typeof patch === "function" ? patch(state) : patch) });
}
/** Swaps in a whole new state: setState merges, so it can't drop keys such as `account`. */
function replaceState(next: WalletState) {
  state = next;
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((l) => l());
}
export function useWallet(): WalletState {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);
}
export function addActivity(a: Omit<Activity, "at">) {
  setState((s) => ({ activity: [{ ...a, at: Date.now() }, ...s.activity].slice(0, 100) }));
}
/**
 * Log out: forget sessions, activity and unsaved salts. A passkey wallet is
 * remembered (address and public key only) so the passkey can unlock it again;
 * forgetting the passkey link would leave recovery as the only way back.
 */
export function logout() {
  replaceState({ ...initial, debug: state.debug, remembered: state.account && state.passkey ? { account: state.account, passkey: state.passkey } : state.remembered });
  sessionStorage.clear();
}
/** Drops the remembered wallet; getting back in then needs a provider or recovery. */
export function forgetRemembered() {
  setState({ remembered: undefined });
}

/** "Simulate lost device": forget everything this browser knows except debug logs. */
export function forgetDevice() {
  replaceState({ ...initial, proofs: state.proofs, activity: state.activity, debug: state.debug });
  sessionStorage.clear();
}
