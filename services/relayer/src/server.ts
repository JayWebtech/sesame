import { Address, nativeToScVal, type Keypair } from "@stellar/stellar-sdk";
import { ContractCallError, addr, type Chain } from "@sesame-wallet/sdk";
import { HttpError, log, Queue, RateLimiter, serve } from "@sesame/service-kit";
import { check, decode, PolicyError, type PolicyContext } from "./policy.js";

export interface RelayerOptions {
  chain: Chain;
  keypair: Keypair;
  factory: string;
  sessionToken: string;
  extraContracts?: string[];
  maxResourceFee?: bigint;
  origins?: string[];
  perIpPerMinute?: number;
  /** MOCK: testnet faucet amount in stroops; 0 disables /faucet. */
  faucetStroops?: bigint;
}

export function createRelayer(o: RelayerOptions) {
  const relayer = o.keypair.publicKey();
  const queue = new Queue(); // one sequence number at a time
  const known = new Set<string>();
  const funded = new Map<string, number>();
  const isSesameAccount = async (a: string) => {
    if (known.has(a)) return true;
    if (!a.startsWith("C")) return false;
    const ok = await o.chain.read<boolean>(o.factory, "is_account", [addr(a)]).catch(() => false);
    if (ok) known.add(a);
    return ok;
  };
  const ctx: PolicyContext = { relayer, factory: o.factory, sessionToken: o.sessionToken, extraContracts: o.extraContracts ?? [], isSesameAccount };
  const fail = (e: unknown): never => {
    if (e instanceof PolicyError) throw new HttpError(403, e.message);
    if (e instanceof ContractCallError) throw new HttpError(422, e.message.split("\n")[0]!.slice(0, 300), e.code);
    throw e;
  };

  return serve({
    name: "relayer",
    origins: o.origins,
    maxBody: 128 * 1024,
    limiter: new RateLimiter(o.perIpPerMinute ?? 20),
    routes: {
      "GET /health": () => ({ ok: true }),
      "GET /info": () => ({ address: relayer, network: o.chain.network.name, factory: o.factory, sessionToken: o.sessionToken }),
      "POST /submit": async ({ body, ip }) => {
        const d = await Promise.resolve(body()).then(decode).catch(fail);
        await check(d, ctx).catch(fail);
        const r = await queue
          .run(() => o.chain.submitHostFunction(o.keypair, d.func, d.auth, { authMode: "enforce", maxResourceFee: o.maxResourceFee ?? 20_000_000n }))
          .catch(fail);
        log("info", "relayed", { contract: d.contract, method: d.method, hash: r.hash, ip });
        return { hash: r.hash, ledger: r.ledger, returnXdr: r.returnXdr, resourceFee: r.resourceFee, cpuInsns: r.cpuInsns };
      },
      // MOCK: testnet-only faucet so demo accounts can pay; not part of the product.
      "POST /faucet": async ({ body }) => {
        if (!o.faucetStroops || o.chain.network.name !== "testnet") throw new HttpError(404, "faucet disabled");
        const { account } = (await body()) as { account?: string };
        if (typeof account !== "string" || !(await isSesameAccount(account))) throw new HttpError(400, "not a Sesame account");
        if (Date.now() - (funded.get(account) ?? 0) < 86_400_000) throw new HttpError(429, "already funded today");
        funded.set(account, Date.now());
        const r = await queue
          .run(() => o.chain.submit(o.keypair, o.sessionToken, "transfer", [new Address(relayer).toScVal(), addr(account), nativeToScVal(o.faucetStroops, { type: "i128" })]))
          .catch((e) => (funded.delete(account), fail(e)));
        return { hash: r.hash, amount: o.faucetStroops.toString() };
      },
    },
  });
}

