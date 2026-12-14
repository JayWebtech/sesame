import type { Keypair } from "@stellar/stellar-sdk";
import { addr, bytes, str, type Chain } from "@sesame-wallet/sdk";

export type KeyStatus = "Pending" | "Active" | "Retired";
export interface KeyRecord {
  fingerprint: Uint8Array;
  status: KeyStatus;
}

/** The jwk_registry calls a watcher makes. */
export interface Registry {
  readonly watcher: string;
  getKids(issuerHash: Uint8Array): Promise<string[]>;
  getKey(issuerHash: Uint8Array, kid: string): Promise<KeyRecord | undefined>;
  getVotes(issuerHash: Uint8Array, kid: string, fingerprint: Uint8Array): Promise<string[]>;
  submitKey(issuerHash: Uint8Array, kid: string, fingerprint: Uint8Array): Promise<string>;
  reportMissing(issuerHash: Uint8Array, kid: string): Promise<string>;
}

/** Unit enum variants decode as `["Active"]`. */
const statusOf = (s: unknown): KeyStatus => (Array.isArray(s) ? s[0] : s) as KeyStatus;

export class ChainRegistry implements Registry {
  readonly watcher: string;
  constructor(readonly chain: Chain, readonly registryId: string, readonly keypair: Keypair) {
    this.watcher = keypair.publicKey();
  }
  getKids(h: Uint8Array) {
    return this.chain.read<string[]>(this.registryId, "get_kids", [bytes(h)]);
  }
  async getKey(h: Uint8Array, kid: string) {
    const r = await this.chain.read<{ fingerprint: Uint8Array; status: unknown } | undefined>(this.registryId, "get_key", [bytes(h), str(kid)]);
    return r ? { fingerprint: new Uint8Array(r.fingerprint), status: statusOf(r.status) } : undefined;
  }
  getVotes(h: Uint8Array, kid: string, fp: Uint8Array) {
    return this.chain.read<string[]>(this.registryId, "get_votes", [bytes(h), str(kid), bytes(fp)]);
  }
  async submitKey(h: Uint8Array, kid: string, fp: Uint8Array) {
    return (await this.chain.submit(this.keypair, this.registryId, "submit_key", [addr(this.watcher), bytes(h), str(kid), bytes(fp)])).hash;
  }
  async reportMissing(h: Uint8Array, kid: string) {
    return (await this.chain.submit(this.keypair, this.registryId, "report_missing", [addr(this.watcher), bytes(h), str(kid)])).hash;
  }
}
