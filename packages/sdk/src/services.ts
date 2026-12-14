/** HTTP clients for the Sesame services (salt, prover, relayer). */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { fromB64, toB64 } from "./bytes.js";

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; code?: number };
  if (!res.ok) throw Object.assign(new Error(json.error ?? `${url}: HTTP ${res.status}`), { code: json.code, status: res.status });
  return json;
}

export interface SaltResponse {
  salt: bigint;
  /** The JWK the token verified against, so the client needs no CORS access to the JWKS. */
  kid: string;
  n: string;
}

export class SaltClient {
  constructor(readonly url: string) {}
  async getSalt(jwt: string): Promise<SaltResponse> {
    const r = await post<{ salt: string; kid: string; n: string }>(`${this.url}/salt`, { jwt });
    return { salt: BigInt(r.salt), kid: r.kid, n: r.n };
  }
}

export interface ProofResult {
  proof: Uint8Array;
  publicInputs: Uint8Array;
  ms?: number;
}

export class ProverClient {
  constructor(readonly url: string) {}
  async prove(inputs: unknown): Promise<ProofResult> {
    const r = await post<{ proof: string; publicInputs: string; ms: number }>(`${this.url}/prove`, { inputs });
    return { proof: fromB64(r.proof), publicInputs: fromB64(r.publicInputs), ms: r.ms };
  }
}

export interface RelayResult {
  hash: string;
  ledger: number;
  returnValue: unknown;
  resourceFee?: string;
  cpuInsns?: number;
}

export class RelayerClient {
  private infoCache?: Promise<{ address: string; network: string }>;
  constructor(readonly url: string) {}
  info() {
    return (this.infoCache ??= fetch(`${this.url}/info`).then((r) => r.json() as Promise<{ address: string; network: string }>));
  }
  async submit(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]): Promise<RelayResult> {
    const r = await post<{ hash: string; ledger: number; returnXdr?: string; resourceFee?: string; cpuInsns?: number }>(`${this.url}/submit`, {
      func: func.toXdr("base64"),
      auth: auth.map((a) => a.toXdr("base64")),
    });
    const returnValue = r.returnXdr ? scValToNative(xdr.ScVal.fromXdr(r.returnXdr, "base64")) : undefined;
    return { hash: r.hash, ledger: r.ledger, returnValue, resourceFee: r.resourceFee, cpuInsns: r.cpuInsns };
  }
  /** MOCK: testnet-only faucet that sends test XLM to a new Sesame account. */
  faucet(account: string) {
    return post<{ hash: string; amount: string }>(`${this.url}/faucet`, { account });
  }
}

export { toB64, fromB64 };
