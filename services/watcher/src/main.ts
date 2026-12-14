/**
 * Watcher entrypoint. Production: one process per host, each with its own
 * WATCHER_SECRET. Local demo: WATCHER_SECRETS=S1,S2,S3 runs three independent
 * watchers in one process (convenience only; they share a failure domain).
 *   --once   poll every issuer once and exit (used by scripts/deploy-testnet.ts)
 */
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { fromHex } from "@sesame-wallet/crypto-utils";
import { providerForIssuer } from "@sesame-wallet/providers";
import { Chain, TESTNET, type Deployments } from "@sesame-wallet/sdk";
import { log, serve } from "@sesame/service-kit";
import { ChainRegistry } from "./registry.js";
import { Watcher, webhookAlert, type WatchedIssuer } from "./watcher.js";

const once = process.argv.includes("--once");
const file = process.env.SESAME_DEPLOYMENTS ?? new URL("../../../deployments/testnet.json", import.meta.url).pathname;
const d = JSON.parse(readFileSync(file, "utf8")) as Deployments;
const network = { ...TESTNET, rpcUrl: process.env.STELLAR_RPC_URL ?? TESTNET.rpcUrl };
const only = process.env.WATCHER_PROVIDERS?.split(",").map((s) => s.trim());

const issuers: WatchedIssuer[] = d.issuers.flatMap((i) => {
  const p = providerForIssuer(i.iss, process.env.DEV_OIDC_URL);
  if (!p || (only && !only.includes(p.id))) return [];
  return [{ name: i.name, issuerHash: fromHex(i.issuerHash), jwksUrl: p.jwksUrl }];
});
const secrets = (process.env.WATCHER_SECRETS ?? process.env.WATCHER_SECRET ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (!secrets.length) throw new Error("set WATCHER_SECRET (or WATCHER_SECRETS for local multi-instance mode)");

const watchers = secrets.map((s) => {
  const kp = Keypair.fromSecret(s);
  const chain = new Chain(network, kp.publicKey());
  return new Watcher(new ChainRegistry(chain, d.contracts.jwkRegistry, kp), issuers, webhookAlert(process.env.ALERT_WEBHOOK_URL, kp.publicKey()));
});
log("info", "watchers starting", { watchers: watchers.map((w) => w.registry.watcher), issuers: issuers.map((i) => i.name), once });

if (once) {
  for (const w of watchers) await w.pollAll();
  process.exit(watchers.every((w) => [...w.last.values()].every((r) => r.ok)) ? 0 : 1);
}

const pollMs = Number(process.env.POLL_SECS ?? 300) * 1000;
const loop = async (w: Watcher) => {
  for (;;) {
    await w.pollAll();
    await new Promise((r) => setTimeout(r, pollMs));
  }
};
watchers.forEach((w, i) => setTimeout(() => void loop(w), i * 2000));

serve({
  name: "watcher",
  routes: {
    "GET /health": ({ res }) => {
      const stale = Date.now() - 3 * pollMs;
      const report = watchers.map((w) => ({ watcher: w.registry.watcher, issuers: [...w.last.values()] }));
      const healthy = watchers.every((w) => [...w.last.values()].every((r) => r.ok || r.at > stale));
      res.statusCode = healthy ? 200 : 503;
      return { healthy, report };
    },
  },
}).listen(Number(process.env.HEALTH_PORT ?? 4300));
