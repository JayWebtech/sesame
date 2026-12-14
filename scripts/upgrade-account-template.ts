/**
 * Uploads the current sesame_account WASM and points the factory at it.
 * Accounts created before keep their code (accounts are not upgradeable in v1).
 *   tsx scripts/upgrade-account-template.ts
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, Operation } from "@stellar/stellar-sdk";
import { toHex } from "@sesame-wallet/crypto-utils";
import { Chain, TESTNET, bytes } from "@sesame-wallet/sdk";
import { DEPLOYMENTS_FILE, ROOT, accountConfigScVal, loadDeployments } from "./lib.js";

const d = loadDeployments();
const chain = new Chain(TESTNET);
const deployer = Keypair.fromSecret(execFileSync("stellar", ["keys", "show", process.env.DEPLOYER ?? "sesame-deployer"]).toString().trim());
const up = await chain.submitOperation(deployer, Operation.uploadContractWasm({ wasm: readFileSync(`${ROOT}target/wasm32v1-none/release/sesame_account.wasm`) }));
const hash = new Uint8Array(up.returnValue as Uint8Array);
const set = await chain.submit(deployer, d.contracts.factory, "set_account_template", [bytes(hash), accountConfigScVal(d.accountConfig)]);
d.accountWasmHash = toHex(hash);
writeFileSync(DEPLOYMENTS_FILE, JSON.stringify(d, null, 2) + "\n");
console.log(JSON.stringify({ accountWasmHash: d.accountWasmHash, uploadTx: up.hash, setTemplateTx: set.hash }));
