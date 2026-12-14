/**
 * What the relayer agrees to pay for. Every check here is about the relayer's
 * own risk (fees, its own authority); contract auth still guards the accounts.
 */
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { credentialAddress } from "@sesame-wallet/sdk";

export interface PolicyContext {
  relayer: string;
  factory: string;
  sessionToken: string;
  /** Extra contracts (e.g. the demo dapp) any method of which may be relayed. */
  extraContracts: string[];
  isSesameAccount(address: string): Promise<boolean>;
}

export class PolicyError extends Error {}

export interface Decoded {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
  contract: string;
  method: string;
  args: xdr.ScVal[];
}

const MAX_AUTH_ENTRIES = 4;

export function decode(body: unknown): Decoded {
  const b = body as { func?: unknown; auth?: unknown };
  if (typeof b?.func !== "string" || !Array.isArray(b.auth) || b.auth.some((a) => typeof a !== "string")) {
    throw new PolicyError("body must be { func: base64, auth: base64[] }");
  }
  if (b.auth.length > MAX_AUTH_ENTRIES) throw new PolicyError("too many auth entries");
  let func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXdr(b.func, "base64");
    auth = (b.auth as string[]).map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64"));
  } catch {
    throw new PolicyError("invalid XDR");
  }
  if (func.type !== "hostFunctionTypeInvokeContract") throw new PolicyError("only contract invocations are relayed");
  const args = func.invokeContract;
  return { func, auth, contract: Address.fromScAddress(args.contractAddress).toString(), method: String(args.functionName), args: args.args };
}

export async function check(d: Decoded, ctx: PolicyContext): Promise<void> {
  for (const e of d.auth) {
    const who = credentialAddress(e);
    if (who === null) throw new PolicyError("source-account credentials are not accepted (they would spend the relayer's authority)");
    if (who === ctx.relayer) throw new PolicyError("auth entries for the relayer address are not accepted");
  }
  const { contract, method } = d;
  if (contract === ctx.factory) {
    if (method !== "create_account") throw new PolicyError(`factory.${method} is not relayed`);
    return;
  }
  if (contract === ctx.sessionToken) {
    if (method !== "transfer") throw new PolicyError(`token.${method} is not relayed`);
    const from = d.args[0];
    const fromAddr = from ? String(scValToNative(from)) : "";
    if (!(await ctx.isSesameAccount(fromAddr))) throw new PolicyError("token transfers must come from a Sesame account");
    return;
  }
  if (ctx.extraContracts.includes(contract)) return;
  if (await ctx.isSesameAccount(contract)) return;
  throw new PolicyError(`contract ${contract} is not on the relayer allow-list`);
}
