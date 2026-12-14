// Writes Prover.toml with a fresh dev-issuer token (for nargo execute / native bb benchmarks).
import { writeFileSync } from "node:fs";
import { buildCircuitInputs, toProverToml } from "@sesame-wallet/crypto-utils";
import { makeIssuer, makeToken } from "../test/helpers.js";
const issuer = await makeIssuer();
const t = await makeToken(issuer);
const { inputs } = await buildCircuitInputs({ jwt: t.jwt, jwkN: issuer.n, salt: t.salt, ephPubkey: t.ephPubkey, maxValidUntil: t.maxValidUntil, randomness: t.randomness });
writeFileSync(new URL("../Prover.toml", import.meta.url), toProverToml(inputs));
