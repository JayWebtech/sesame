/** Starts dev-oidc, salt-service, prover-server and relayer in-process on given ports. */
import type { Server } from "node:http";
import { homedir } from "node:os";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { DEV_CLIENT_ID, enabledProviders } from "@sesame-wallet/providers";
import { Chain, TESTNET, type Deployments } from "@sesame-wallet/sdk";
import { createDevOidc } from "@sesame/dev-oidc/src/server.js";
import { createSaltService } from "@sesame/salt-service/src/server.js";
import { loadProver } from "@sesame/prover-server/src/prover.js";
import { createProverServer } from "@sesame/prover-server/src/server.js";
import { createRelayer } from "@sesame/relayer/src/server.js";
import { ROOT } from "./lib.js";

export interface LocalServices {
  urls: { oidc: string; salt: string; prover: string; relayer: string };
  issue: (p: { sub: string; aud: string; nonce: string }) => Promise<string>;
  close: () => void;
}

export async function startLocalServices(
  d: Deployments, secrets: Record<string, string>, ports = { oidc: 4000, salt: 4100, prover: 4200, relayer: 4400 },
  appOrigins = ["http://localhost:3000", "http://localhost:3001"],
  oidcPublicUrl = `http://localhost:${ports.oidc}`,
): Promise<LocalServices> {
  const servers: Server[] = [];
  const listen = (s: Server, port: number) => new Promise<string>((r) => { servers.push(s); s.listen(port, process.env.BIND_HOST ?? "127.0.0.1", () => r(`http://localhost:${port}`)); });
  const devKey = JSON.parse(readFileSync(`${ROOT}services/dev-oidc/keys/dev-test-key.json`, "utf8"));
  const dev = createDevOidc({
    publicUrl: oidcPublicUrl, keys: [devKey], clients: [DEV_CLIENT_ID],
    redirectPrefixes: appOrigins.map((o) => `${o}/`), adminToken: secrets.DEV_OIDC_ADMIN_TOKEN ?? "dev-admin-token", allowDirectIssue: true,
  });
  const oidc = await listen(dev.server, ports.oidc);
  const salt = await listen(createSaltService({
    masterSecret: Buffer.from(secrets.SALT_MASTER_SECRET!, "hex"),
    // every provider with a client id in the environment, plus the dev issuer
    issuers: enabledProviders(secrets, oidc).map((e) => ({ issuers: e.provider.issuers, jwksUrl: e.provider.jwksUrl, audiences: e.clientIds })),
  }), ports.salt);
  const prover = await listen(createProverServer({ prover: await loadProver(`${ROOT}circuits/oidc_jwt/target/oidc_jwt.json`, process.env.BB_PATH ?? `${homedir()}/.bb/bin/bb`) }), ports.prover);
  const keypair = Keypair.fromSecret(secrets.RELAYER_SECRET!);
  const relayer = await listen(createRelayer({
    chain: new Chain(TESTNET, keypair.publicKey()), keypair,
    factory: d.contracts.factory, sessionToken: d.contracts.sessionToken, faucetStroops: 100_0000000n,
  }), ports.relayer);
  return { urls: { oidc, salt, prover, relayer }, issue: dev.issue as LocalServices["issue"], close: () => servers.forEach((s) => s.close()) };
}
