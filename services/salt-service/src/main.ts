import { enabledProviders } from "@sesame-wallet/providers";
import { env, log } from "@sesame/service-kit";
import { createSaltService } from "./server.js";

const secretHex = env("SALT_MASTER_SECRET");
if (!/^[0-9a-f]{64,}$/i.test(secretHex) || /^0+$/.test(secretHex)) {
  throw new Error("SALT_MASTER_SECRET must be >= 32 random bytes, hex encoded (openssl rand -hex 32)");
}
const providers = enabledProviders(process.env, process.env.DEV_OIDC_URL);
const server = createSaltService({
  masterSecret: Buffer.from(secretHex, "hex"),
  issuers: providers.map((p) => ({ issuers: p.provider.issuers, jwksUrl: p.provider.jwksUrl, audiences: p.clientIds })),
  origins: (process.env.CORS_ORIGINS ?? "*").split(","),
});
const port = Number(process.env.SALT_PORT ?? 4100);
server.listen(port, () => log("info", "salt-service listening", { port, providers: providers.map((p) => p.provider.id) }));
