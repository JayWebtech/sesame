/**
 * End-to-end test against the live testnet deployment, with local services
 * (dev-oidc, salt, native prover, relayer) started in-process. Every on-chain
 * step is a real transaction; results go to stdout as JSON for docs/benchmarks.md.
 *   pnpm e2e
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { DEV_CLIENT_ID } from "@sesame-wallet/providers";
import { ContractCallError, Sesame, TESTNET, addr, newEphemeral, type RelayResult } from "@sesame-wallet/sdk";
import { ROOT, loadDeployments, readSecrets, sleep } from "./lib.js";
import { startLocalServices } from "./local-services.js";
import { softPasskey } from "./test-authenticator.js";

const d = loadDeployments();
const svc = await startLocalServices(d, readSecrets(), { oidc: 4900, salt: 4901, prover: 4902, relayer: 4903 });
const sesame = new Sesame({ network: TESTNET, deployments: d, relayerUrl: svc.urls.relayer, saltUrl: svc.urls.salt, proverUrl: svc.urls.prover });
const results: Array<Record<string, unknown>> = [];
const step = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
  const t0 = performance.now();
  const r = await run();
  const rr = r as Partial<RelayResult>;
  const row = { step: name, ms: Math.round(performance.now() - t0), tx: rr?.hash, resourceFee: rr?.resourceFee, cpuInsns: rr?.cpuInsns };
  results.push(row);
  console.log(JSON.stringify(row));
  return r;
};
/** `want`: a contract error code, or a pattern for host errors that carry none. */
const expectError = async (name: string, want: number | RegExp, run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (e) {
    const got = (e as ContractCallError & { code?: number }).code;
    const ok = typeof want === "number" ? got === want : want.test((e as Error).message);
    if (!ok) throw new Error(`${name}: expected ${want}, got ${got}: ${(e as Error).message.slice(0, 500)}`);
    console.log(JSON.stringify({ step: name, rejected: String(want) }));
    results.push({ step: name, rejected: String(want) });
    return;
  }
  throw new Error(`${name}: expected rejection ${want}`);
};

const sub = `e2e-${randomUUID().slice(0, 8)}`;
const login = async (validFor = 3600) => {
  const eph = await newEphemeral(validFor);
  const jwt = await svc.issue({ sub, aud: DEV_CLIENT_ID, nonce: eph.nonce });
  return sesame.proveLogin(jwt, eph);
};

try {
  // 1. passkey account, deployed by the factory through the relayer
  const pkA = softPasskey(d.contracts.webauthnVerifier);
  const predicted = await sesame.accountAddress(pkA.publicKey);
  const { address: account } = await step("create_account", () => sesame.createAccount(pkA.publicKey));
  if (account !== predicted) throw new Error("factory address mismatch");
  await step("faucet (testnet MOCK)", () => sesame.relayer.faucet(account));
  const ownerA = { account, signer: pkA.signer, ruleId: await sesame.adminRuleId(account) };

  // 2. link a social identity (passkey-authorized)
  const lp1 = await step("prove login #1 (server, native bb)", () => login());
  await step("link_identity", () => sesame.linkIdentity(ownerA, lp1));
  const found = await sesame.lookup(lp1.issuerHash, lp1.addressSeed);
  if (found !== account) throw new Error(`lookup returned ${found}`);

  // 3. social-login session: no passkey prompt
  const lp2 = await step("prove login #2", () => login());
  const { ruleId } = await step("activate_session", () => sesame.activateSession(account, lp2));
  const to = Keypair.random().publicKey();
  const before = await sesame.balance(account);
  await step("session transfer 1 XLM", () => sesame.transfer(account, lp2.eph, ruleId, d.readSource, 1_0000000n));
  const after = await sesame.balance(account);
  if (before - after !== 1_0000000n) throw new Error(`balance moved by ${before - after}`);
  await expectError("replayed proof", 107, () => sesame.activateSession(account, lp2));
  // top up above the 100 XLM/day session limit so the policy (not the balance) is what refuses
  const relayerKp = Keypair.fromSecret(readSecrets().RELAYER_SECRET!);
  await sesame.chain.submit(relayerKp, d.contracts.sessionToken, "transfer", [addr(relayerKp.publicKey()), addr(account), nativeToScVal(200_0000000n, { type: "i128" })]);
  // the policy panics inside __check_auth, which the host reports as an auth failure
  await expectError("session over spend limit", /Error\(Auth, InvalidAction\)/, () => sesame.transfer(account, lp2.eph, ruleId, d.readSource, 150_0000000n));

  // 4. "lost device": an attacker-style recovery is cancelled by the owner's passkey
  const pkX = softPasskey(d.contracts.webauthnVerifier);
  const lpX = await step("prove login (recovery attempt)", () => login());
  await step("start_recovery (to be cancelled)", () => sesame.startRecovery(account, pkX.publicKey, lpX));
  await step("cancel_recovery by passkey", () => sesame.cancelRecoveryAsOwner(ownerA));
  if (await sesame.pendingRecovery(account)) throw new Error("recovery still pending after cancel");

  // 5. real recovery with the social login onto a new passkey
  const pkB = softPasskey(d.contracts.webauthnVerifier);
  const lp3 = await step("prove login #3", () => login());
  await step("start_recovery", () => sesame.startRecovery(account, pkB.publicKey, lp3));
  await expectError("finalize before delay", 114, () => sesame.finalizeRecovery(account));
  const pending = await sesame.pendingRecovery(account);
  const waitMs = (Number(pending!.executes_at) - Math.floor(Date.now() / 1000) + 12) * 1000;
  console.log(JSON.stringify({ step: "waiting for recovery delay", seconds: Math.round(waitMs / 1000) }));
  await sleep(Math.max(waitMs, 0));
  await step("finalize_recovery", () => sesame.finalizeRecovery(account));
  const ownerB = { account, signer: pkB.signer, ruleId: await sesame.adminRuleId(account) };
  await step("add_guardian with new passkey", () => sesame.addGuardian(ownerB, to));
  await step("passkey payment 2 XLM", () => sesame.transferWithPasskey(ownerB, d.readSource, 2_0000000n));
  try {
    await sesame.removeGuardian(ownerA, to);
    throw new Error("old passkey still works after recovery");
  } catch (e) {
    if ((e as Error).message.includes("still works")) throw e;
    console.log(JSON.stringify({ step: "old passkey rejected after recovery", ok: true }));
  }
  const status = await sesame.status(account);
  console.log(JSON.stringify({ step: "final status", identities: status.identities.length, guardians: status.guardians, sessions: status.sessions.length }));
  writeFileSync(`${ROOT}deployments/e2e-last-run.json`, JSON.stringify({ at: new Date().toISOString(), account, results }, null, 2) + "\n");
  console.log(JSON.stringify({ e2e: "PASS", account, explorer: `${TESTNET.explorer}/contract/${account}` }));
} catch (e) {
  console.error(JSON.stringify({ e2e: "FAIL", error: (e as Error).message.slice(0, 2000) }));
  process.exitCode = 1;
} finally {
  svc.close();
}
