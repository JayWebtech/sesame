import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDevOidc, type DevKey } from "./server.js";

const here = dirname(fileURLToPath(import.meta.url));
// Default key: committed, public, TEST ONLY. Runtime rotations go to data/keys.json.
const defaultKeyFile = join(here, "../keys/dev-test-key.json");
const stateFile = process.env.DEV_OIDC_STATE ?? join(here, "../data/keys.json");

function loadKeys(): DevKey[] {
  if (existsSync(stateFile)) return JSON.parse(readFileSync(stateFile, "utf8")) as DevKey[];
  return [JSON.parse(readFileSync(defaultKeyFile, "utf8")) as DevKey];
}

const port = Number(process.env.DEV_OIDC_PORT ?? 4000);
const { server } = createDevOidc({
  publicUrl: (process.env.DEV_OIDC_PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ""),
  keys: loadKeys(),
  clients: (process.env.DEV_OIDC_CLIENTS ?? "sesame-wallet-dev").split(","),
  redirectPrefixes: (process.env.DEV_OIDC_REDIRECT_PREFIXES ?? "http://localhost:3000/,http://127.0.0.1:3000/,http://localhost:3001/").split(","),
  adminToken: process.env.DEV_OIDC_ADMIN_TOKEN ?? "dev-admin-token",
  allowDirectIssue: process.env.DEV_OIDC_ALLOW_DIRECT_ISSUE !== "0",
  onKeysChanged: (keys) => {
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(keys, null, 2));
  },
});
server.listen(port, () => console.log(JSON.stringify({ svc: "dev-oidc", msg: "listening", port, testOnly: true })));
