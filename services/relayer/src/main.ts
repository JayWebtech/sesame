import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { Chain, TESTNET, type Deployments } from "@sesame-wallet/sdk";
import { env, log } from "@sesame/service-kit";
import { createRelayer } from "./server.js";

const file = process.env.SESAME_DEPLOYMENTS ?? new URL("../../../deployments/testnet.json", import.meta.url).pathname;
const d = JSON.parse(readFileSync(file, "utf8")) as Deployments;
const keypair = Keypair.fromSecret(env("RELAYER_SECRET"));
const chain = new Chain({ ...TESTNET, rpcUrl: process.env.STELLAR_RPC_URL ?? TESTNET.rpcUrl }, keypair.publicKey());
const port = Number(process.env.RELAYER_PORT ?? 4400);
createRelayer({
  chain, keypair,
  factory: d.contracts.factory,
  sessionToken: d.contracts.sessionToken,
  extraContracts: (process.env.RELAYER_EXTRA_CONTRACTS ?? "").split(",").filter(Boolean),
  maxResourceFee: BigInt(process.env.RELAYER_MAX_RESOURCE_FEE ?? 20_000_000),
  origins: (process.env.CORS_ORIGINS ?? "*").split(","),
  faucetStroops: BigInt(process.env.RELAYER_FAUCET_STROOPS ?? 100_0000000),
}).listen(port, () => log("info", "relayer listening", { port, address: keypair.publicKey() }));
