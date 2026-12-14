/** Thin Soroban RPC client: read-only simulation, and sign-and-submit for G accounts. */
import {
  Account, Address, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import type { Network } from "./config.js";

export class ContractCallError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = "ContractCallError";
  }
}

/** Extracts `#N` from host errors like `Error(Contract, #105)`. */
export function contractErrorCode(message: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(message);
  return m ? Number(m[1]) : undefined;
}

export function invokeFn(contractId: string, method: string, args: xdr.ScVal[]): xdr.HostFunction {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({ contractAddress: new Address(contractId).toScAddress(), functionName: method, args }),
  );
}

export interface Submitted {
  hash: string;
  ledger: number;
  returnValue: unknown;
  /** base64 XDR of the return ScVal (JSON-safe form of `returnValue`). */
  returnXdr?: string;
  /** Simulated minimum resource fee (stroops) and CPU instructions. */
  resourceFee?: string;
  cpuInsns?: number;
}

export interface SubmitOptions {
  maxResourceFee?: bigint;
  authMode?: rpc.Api.SimulationAuthMode;
}

export class Chain {
  readonly server: rpc.Server;
  constructor(readonly network: Network, readonly readSource?: string) {
    this.server = new rpc.Server(network.rpcUrl, { allowHttp: network.rpcUrl.startsWith("http://") });
  }

  async simulate(source: string, func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[] = []) {
    const tx = new TransactionBuilder(new Account(source, "0"), { fee: "100", networkPassphrase: this.network.passphrase })
      .addOperation(Operation.invokeHostFunction({ func, auth }))
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error, contractErrorCode(sim.error));
    return sim as rpc.Api.SimulateTransactionSuccessResponse;
  }

  /** Simulates a view call and returns its native value. */
  async read<T = unknown>(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
    if (!this.readSource) throw new Error("Chain.readSource is not set");
    const sim = await this.simulate(this.readSource, invokeFn(contractId, method, args));
    return (sim.result ? scValToNative(sim.result.retval) : undefined) as T;
  }

  /** Builds, simulates, signs and submits a call with `signer` as source (and auth). */
  async submit(signer: Keypair, contractId: string, method: string, args: xdr.ScVal[]): Promise<Submitted> {
    return this.submitHostFunction(signer, invokeFn(contractId, method, args), []);
  }

  submitHostFunction(
    signer: Keypair,
    func: xdr.HostFunction,
    auth: xdr.SorobanAuthorizationEntry[],
    opts: SubmitOptions = {},
  ): Promise<Submitted> {
    return this.submitOperation(signer, Operation.invokeHostFunction({ func, auth }), opts);
  }

  /** Simulates (with `opts.authMode`), checks the fee cap, assembles, signs and sends. */
  async submitOperation(signer: Keypair, op: xdr.Operation, opts: SubmitOptions = {}): Promise<Submitted> {
    const account = await this.server.getAccount(signer.publicKey());
    const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: this.network.passphrase })
      .addOperation(op)
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx, undefined, opts.authMode);
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error, contractErrorCode(sim.error));
    if (opts.maxResourceFee !== undefined && BigInt(sim.minResourceFee) > opts.maxResourceFee) {
      throw new ContractCallError(`resource fee ${sim.minResourceFee} exceeds cap ${opts.maxResourceFee}`);
    }
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);
    const r = await this.send(prepared);
    return { ...r, resourceFee: String(sim.minResourceFee), cpuInsns: Number((sim.transactionData.build() as unknown as { resources: { instructions: number } }).resources.instructions) };
  }

  async send(tx: ReturnType<TransactionBuilder["build"]>): Promise<Submitted> {
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
      throw new ContractCallError(`sendTransaction ${sent.status}: ${sent.errorResult?.toXdr("base64") ?? ""}`);
    }
    const res = await this.server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
    if (res.status !== "SUCCESS") {
      const detail = "resultXdr" in res && res.resultXdr ? res.resultXdr.toXdr("base64") : res.status;
      throw new ContractCallError(`transaction ${sent.hash} failed: ${detail}`);
    }
    return {
      hash: sent.hash,
      ledger: res.ledger,
      returnValue: res.returnValue ? scValToNative(res.returnValue) : undefined,
      returnXdr: res.returnValue?.toXdr("base64"),
    };
  }

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }
}
