/**
 * Starts every backend service for the local demo against the deployed testnet
 * contracts: dev-oidc :4000, salt :4100, prover :4200, relayer :4400 and, if
 * this machine holds watcher keys, the watchers (health on :4300).
 */
import { spawn } from "node:child_process";
import { DEPLOYMENTS_FILE, ROOT, loadDeployments, readSecrets } from "./lib.js";
import { startLocalServices } from "./local-services.js";

const d = loadDeployments();
const secrets = { ...readSecrets(), ...process.env } as Record<string, string>;
if (!secrets.RELAYER_SECRET || !secrets.SALT_MASTER_SECRET) throw new Error("run `pnpm demo:seed` first");
// hosted mode (scripts/serve.sh): the apps and the dev issuer live under one public URL
const pub = process.env.SESAME_PUBLIC_URL?.replace(/\/$/, "");
const svc = pub
  ? await startLocalServices(d, secrets, undefined, [pub], `${pub}/api/oidc`)
  : await startLocalServices(d, secrets);
console.log(JSON.stringify({ msg: "services up", ...svc.urls }));

let watcher: ReturnType<typeof spawn> | undefined;
if (secrets.WATCHER_SECRETS) {
  watcher = spawn("npx", ["tsx", "src/main.ts"], {
    cwd: `${ROOT}services/watcher`, stdio: "inherit",
    env: { ...process.env, WATCHER_SECRETS: secrets.WATCHER_SECRETS, SESAME_DEPLOYMENTS: DEPLOYMENTS_FILE, DEV_OIDC_URL: svc.urls.oidc, POLL_SECS: process.env.POLL_SECS ?? "30" },
  });
} else {
  console.log(JSON.stringify({ msg: "no watcher keys on this machine: key rotation demo is read-only" }));
}
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (svc.close(), watcher?.kill(), process.exit(0)));
