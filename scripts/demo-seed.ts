/**
 * Prepares this machine for `pnpm demo`: creates a local relayer key and salt
 * secret (in .env.testnet.local, never committed) and funds the relayer with
 * testnet XLM from Friendbot.
 */
import { TESTNET } from "@sesame-wallet/sdk";
import { ensureSecrets, friendbot, loadDeployments } from "./lib.js";

const d = loadDeployments();
const { relayer, watchers } = ensureSecrets();
await friendbot(relayer.publicKey());
for (const w of watchers) await friendbot(w.publicKey());
console.log(JSON.stringify({
  relayer: relayer.publicKey(),
  watchers: watchers.length ? watchers.map((w) => w.publicKey()) : "none (watcher keys belong to the deployment operator)",
  factory: d.contracts.factory,
  explorer: `${TESTNET.explorer}/account/${relayer.publicKey()}`,
}));
