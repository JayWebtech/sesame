/**
 * One watcher: mirrors each issuer's JWKS into the on-chain registry by voting
 * for keys it sees and reporting keys that disappeared. A failed fetch or an
 * empty JWKS never produces "missing" votes (provider outage protection).
 */
import { toHex } from "@sesame-wallet/crypto-utils";
import { log } from "@sesame/service-kit";
import { fetchJwks, type JwksSnapshot } from "./jwks.js";
import type { Registry } from "./registry.js";

export interface WatchedIssuer {
  name: string;
  issuerHash: Uint8Array;
  jwksUrl: string;
}

export type AlertFn = (event: string, detail: Record<string, unknown>) => void | Promise<void>;

export interface PollResult {
  issuer: string;
  ok: boolean;
  at: number;
  keys: number;
  actions: Array<{ action: "submit_key" | "report_missing"; kid: string; tx?: string; error?: string }>;
  error?: string;
}

const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export class Watcher {
  readonly last = new Map<string, PollResult>();
  private reportedMissing = new Set<string>();

  constructor(
    readonly registry: Registry,
    readonly issuers: WatchedIssuer[],
    readonly alert: AlertFn = () => {},
    readonly fetch: (url: string) => Promise<JwksSnapshot> = fetchJwks,
  ) {}

  async pollAll(): Promise<PollResult[]> {
    const out: PollResult[] = [];
    for (const i of this.issuers) out.push(await this.poll(i));
    return out;
  }

  async poll(i: WatchedIssuer): Promise<PollResult> {
    const r: PollResult = { issuer: i.name, ok: true, at: Date.now(), keys: 0, actions: [] };
    const me = this.registry.watcher;
    const h = i.issuerHash;
    try {
      const snap = await this.fetch(i.jwksUrl);
      r.keys = snap.keys.length;
      for (const s of snap.skipped) log("info", "jwks key skipped", { issuer: i.name, kid: s.kid, reason: s.reason, watcher: me });

      for (const k of snap.keys) {
        const rec = await this.registry.getKey(h, k.kid);
        this.reportedMissing.delete(`${toHex(h)}/${k.kid}`);
        if (rec && !eq(rec.fingerprint, k.fingerprint)) {
          await this.alert("key_conflict", { issuer: i.name, kid: k.kid, onchain: toHex(rec.fingerprint), jwks: toHex(k.fingerprint) });
        } else if (rec && rec.status === "Active") {
          continue;
        }
        if ((await this.registry.getVotes(h, k.kid, k.fingerprint)).includes(me)) continue;
        await this.act(r, "submit_key", k.kid, () => this.registry.submitKey(h, k.kid, k.fingerprint));
      }

      if (snap.keys.length === 0) {
        await this.alert("jwks_empty", { issuer: i.name });
      } else {
        const seen = new Set(snap.keys.map((k) => k.kid));
        for (const kid of await this.registry.getKids(h)) {
          const key = `${toHex(h)}/${kid}`;
          if (seen.has(kid) || this.reportedMissing.has(key)) continue;
          const rec = await this.registry.getKey(h, kid);
          if (!rec || rec.status === "Retired") continue;
          await this.act(r, "report_missing", kid, () => this.registry.reportMissing(h, kid));
          this.reportedMissing.add(key);
        }
      }
    } catch (e) {
      r.ok = false;
      r.error = e instanceof Error ? e.message : String(e);
      await this.alert("poll_failed", { issuer: i.name, error: r.error });
    }
    this.last.set(i.name, r);
    log(r.ok ? "info" : "warn", "poll", { watcher: me, issuer: i.name, ok: r.ok, keys: r.keys, actions: r.actions, error: r.error });
    return r;
  }

  private async act(r: PollResult, action: "submit_key" | "report_missing", kid: string, run: () => Promise<string>) {
    try {
      r.actions.push({ action, kid, tx: await run() });
    } catch (e) {
      r.ok = false;
      const error = e instanceof Error ? e.message : String(e);
      r.actions.push({ action, kid, error });
      await this.alert(`${action}_failed`, { kid, error });
    }
  }
}

/** Posts alerts to a Slack/Discord-compatible webhook, if configured. */
export function webhookAlert(url: string | undefined, watcher: string): AlertFn {
  return async (event, detail) => {
    log("warn", `alert: ${event}`, { watcher, ...detail });
    if (!url) return;
    const text = `[sesame watcher ${watcher.slice(0, 6)}] ${event}: ${JSON.stringify(detail)}`;
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(5000) })
      .catch((e) => log("error", "alert webhook failed", { err: String(e) }));
  };
}
