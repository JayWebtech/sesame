import { homedir } from "node:os";
import { log } from "@sesame/service-kit";
import { loadProver } from "./prover.js";
import { createProverServer } from "./server.js";

const circuitPath = process.env.CIRCUIT_JSON ?? new URL("../../../circuits/oidc_jwt/target/oidc_jwt.json", import.meta.url).pathname;
const prover = await loadProver(circuitPath, process.env.BB_PATH ?? `${homedir()}/.bb/bin/bb`);
const port = Number(process.env.PROVER_PORT ?? 4200);
createProverServer({ prover, origins: (process.env.CORS_ORIGINS ?? "*").split(","), concurrency: Number(process.env.PROVER_CONCURRENCY ?? 2) })
  .listen(port, () => log("info", "prover-server listening", { port, prover: prover.kind }));
