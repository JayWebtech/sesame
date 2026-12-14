// Decision-gate measurement: simulate zk_verifier.verify on testnet and print
// CPU instructions, memory, tx size and min resource fee. Usage:
//   tsx scripts/measure-verify.ts <verifierContractId> [fixtureName]
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Contract, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";

const [contractId, fixture = "alice_a_1"] = process.argv.slice(2);
if (!contractId) throw new Error("usage: measure-verify <contractId> [fixture]");
const server = new rpc.Server(process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org");
const pub = execFileSync("stellar", ["keys", "address", "sesame-deployer"]).toString().trim();
const account = await server.getAccount(pub);
const fx = new URL(`../circuits/oidc_jwt/fixtures/${fixture}`, import.meta.url).pathname;
const op = new Contract(contractId).call("verify",
  nativeToScVal(readFileSync(`${fx}.proof`)), nativeToScVal(readFileSync(`${fx}.pi`)));
const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(60).build();
const sim = await server.simulateTransaction(tx);
if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
const data = sim.transactionData.build() as unknown as { resources: Record<string, unknown> };
const res = data.resources;
const prepared = rpc.assembleTransaction(tx, sim).build();
console.log(JSON.stringify({
  fixture,
  result: sim.result?.retval ? scValToNative(sim.result.retval) : null,
  cpuInsns: Number(res.instructions),
  readBytes: Number(res.diskReadBytes ?? res.disk_read_bytes), writeBytes: Number(res.writeBytes ?? res.write_bytes),
  txSizeBytes: prepared.toXDR().length * 3 / 4,
  minResourceFeeStroops: Number(sim.minResourceFee),
  latestLedger: sim.latestLedger,
}));
