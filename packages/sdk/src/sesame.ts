/** High-level Sesame client: login proofs, account lifecycle, sessions and recovery. */
import { Keypair, nativeToScVal, type xdr } from "@stellar/stellar-sdk";
import { buildCircuitInputs, computeNonce, initCrypto, randomField } from "@sesame-wallet/crypto-utils";
import { credentialAddress, ed25519Signer, signAccountEntry, type ExternalSigner } from "./auth.js";
import { Chain, invokeFn } from "./chain.js";
import type { Deployments, Network } from "./config.js";
import { native } from "./native.js";
import { addr, bytes, variant } from "./scval.js";
import { ProverClient, RelayerClient, SaltClient, type ProofResult, type RelayResult } from "./services.js";

export interface SesameOptions {
  network: Network;
  deployments: Deployments;
  relayerUrl: string;
  saltUrl: string;
  proverUrl?: string;
}

/** Ephemeral session key; its public key, expiry and randomness are bound into the OIDC nonce. */
export interface Ephemeral {
  seed: Uint8Array;
  publicKey: Uint8Array;
  maxValidUntil: bigint;
  randomness: bigint;
  nonce: string;
}

export interface LoginProof {
  proof: Uint8Array;
  publicInputs: Uint8Array;
  issuerHash: Uint8Array;
  addressSeed: Uint8Array;
  claims: { iss: string; aud: string; sub: string };
  eph: Ephemeral;
  /** Needed to rebuild proofs if the salt service disappears: offer the user a backup, never log it. */
  salt: bigint;
}

export interface SecurityStatus {
  identities: Array<[Uint8Array, { aud_hash: Uint8Array; address_seed: Uint8Array; linked_at: bigint }]>;
  guardians: string[];
  sessions: Array<[Uint8Array, { issuer_hash: Uint8Array; valid_until: bigint; rule_id: number }]>;
  recovery_pending: boolean;
  admin_rules: number[];
  config: Record<string, unknown>;
}

export interface PendingRecovery {
  new_passkey: Uint8Array;
  started_at: bigint;
  executes_at: bigint;
  via_issuer: Uint8Array;
  approvals: unknown[];
}

export interface Signing {
  account: string;
  signer: ExternalSigner;
  ruleId: number;
}

export type Prove = (inputs: unknown) => Promise<ProofResult>;

const SIG_VALID_LEDGERS = 60; // ~5 minutes

export async function newEphemeral(validForSecs: number, nowSecs = Math.floor(Date.now() / 1000)): Promise<Ephemeral> {
  await initCrypto();
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const publicKey = Keypair.fromRawEd25519Seed(seed).rawPublicKey();
  const maxValidUntil = BigInt(nowSecs + validForSecs);
  const randomness = randomField();
  return { seed, publicKey, maxValidUntil, randomness, nonce: await computeNonce(publicKey, maxValidUntil, randomness) };
}

export class Sesame {
  readonly chain: Chain;
  readonly relayer: RelayerClient;
  readonly salt: SaltClient;
  readonly prover?: ProverClient;

  constructor(readonly opts: SesameOptions) {
    this.chain = new Chain(opts.network, opts.deployments.readSource);
    this.relayer = new RelayerClient(opts.relayerUrl);
    this.salt = new SaltClient(opts.saltUrl);
    if (opts.proverUrl) this.prover = new ProverClient(opts.proverUrl);
  }

  get contracts() {
    return this.opts.deployments.contracts;
  }

  sessionSigner(eph: Ephemeral): ExternalSigner {
    return ed25519Signer(this.contracts.ed25519Verifier, eph.seed);
  }

  // ------------------------------------------------------------------ login

  /** Salt lookup, circuit inputs and proof for an ID token whose nonce commits to `eph`. */
  async proveLogin(jwt: string, eph: Ephemeral, prove?: Prove): Promise<LoginProof> {
    await initCrypto();
    const { salt, n } = await this.salt.getSalt(jwt);
    const { inputs, claims } = await buildCircuitInputs({
      jwt, jwkN: n, salt, ephPubkey: eph.publicKey, maxValidUntil: eph.maxValidUntil, randomness: eph.randomness,
    });
    const p = prove ?? (this.prover ? (i: unknown) => this.prover!.prove(i) : undefined);
    if (!p) throw new Error("no prover configured");
    const { proof, publicInputs } = await p(inputs);
    return {
      proof, publicInputs, eph, salt,
      issuerHash: publicInputs.slice(0, 32),
      addressSeed: publicInputs.slice(96, 128),
      claims: { iss: String(claims.iss), aud: String(claims.aud), sub: String(claims.sub) },
    };
  }

  // ------------------------------------------------------------------ reads

  accountAddress(passkey: Uint8Array): Promise<string> {
    return this.chain.read(this.contracts.factory, "get_account_address", [bytes(passkey)]);
  }

  /** The Sesame account linked to a social identity, if any. */
  lookup(issuerHash: Uint8Array, addressSeed: Uint8Array): Promise<string | undefined> {
    return this.chain.read(this.contracts.factory, "lookup", [bytes(issuerHash), bytes(addressSeed)]);
  }

  async isDeployed(account: string): Promise<boolean> {
    return this.chain.read<boolean>(this.contracts.factory, "is_account", [addr(account)]);
  }

  async status(account: string): Promise<SecurityStatus> {
    const sim = await this.chain.simulate(this.chain.readSource!, invokeFn(account, "get_security_status", []));
    return native(sim.result!.retval) as SecurityStatus;
  }

  async pendingRecovery(account: string): Promise<PendingRecovery | undefined> {
    return (await this.chain.read<PendingRecovery | undefined>(account, "get_pending_recovery")) ?? undefined;
  }

  async balance(account: string): Promise<bigint> {
    return BigInt(await this.chain.read<bigint>(this.contracts.sessionToken, "balance", [addr(account)]));
  }

  async adminRuleId(account: string): Promise<number> {
    const id = (await this.status(account)).admin_rules[0];
    if (id === undefined) throw new Error("account has no admin rule");
    return id;
  }

  // ------------------------------------------------------------------ writes (via relayer)

  /** Simulates with the relayer as source, signs `signing.account`'s auth entries, relays. */
  async relay(contractId: string, method: string, args: xdr.ScVal[], signing?: Signing): Promise<RelayResult> {
    const func = invokeFn(contractId, method, args);
    const { address: relayer } = await this.relayer.info();
    const sim = await this.chain.simulate(relayer, func);
    const validUntil = sim.latestLedger + SIG_VALID_LEDGERS;
    const auth = await Promise.all(
      (sim.result?.auth ?? []).map((e) => {
        const who = credentialAddress(e);
        if (who === null) throw new Error("call needs the relayer's own authorization; refusing");
        if (!signing || who !== signing.account) throw new Error(`call needs authorization from ${who}`);
        return signAccountEntry(e, signing.account, signing.signer, signing.ruleId, validUntil, this.opts.network.passphrase);
      }),
    );
    return this.relayer.submit(func, auth);
  }

  async createAccount(passkey: Uint8Array): Promise<RelayResult & { address: string }> {
    const r = await this.relay(this.contracts.factory, "create_account", [bytes(passkey)]);
    return { ...r, address: r.returnValue as string };
  }

  linkIdentity(owner: Signing, lp: LoginProof) {
    return this.relay(owner.account, "link_identity", [bytes(lp.proof), bytes(lp.publicInputs)], owner);
  }

  unlinkIdentity(owner: Signing, issuerHash: Uint8Array) {
    return this.relay(owner.account, "unlink_identity", [bytes(issuerHash)], owner);
  }

  /** Installs a session rule for the proof's ephemeral key. Needs no passkey. */
  async activateSession(account: string, lp: LoginProof): Promise<RelayResult & { ruleId: number }> {
    const r = await this.relay(account, "activate_session", [bytes(lp.proof), bytes(lp.publicInputs)]);
    return { ...r, ruleId: Number(r.returnValue) };
  }

  revokeSession(owner: Signing, ephPublicKey: Uint8Array) {
    return this.relay(owner.account, "revoke_session", [bytes(ephPublicKey)], owner);
  }

  addGuardian(owner: Signing, guardian: string) {
    return this.relay(owner.account, "add_guardian", [addr(guardian)], owner);
  }

  removeGuardian(owner: Signing, guardian: string) {
    return this.relay(owner.account, "remove_guardian", [addr(guardian)], owner);
  }

  /** Spends the session token from `account` with the session (ephemeral) key. */
  transfer(account: string, eph: Ephemeral, ruleId: number, to: string, amount: bigint) {
    return this.relay(
      this.contracts.sessionToken, "transfer",
      [addr(account), addr(to), nativeToScVal(amount, { type: "i128" })],
      { account, signer: this.sessionSigner(eph), ruleId },
    );
  }

  /** Spends with the passkey (admin rule); no session limit applies. */
  transferWithPasskey(owner: Signing, to: string, amount: bigint) {
    return this.relay(this.contracts.sessionToken, "transfer", [addr(owner.account), addr(to), nativeToScVal(amount, { type: "i128" })], owner);
  }

  private async recoverySig(account: string, action: "recover" | "approve", newPasskey: Uint8Array, eph: Ephemeral) {
    const msg = await this.chain.read<Uint8Array>(account, "recovery_message", [nativeToScVal(action, { type: "symbol" }), bytes(newPasskey)]);
    return Keypair.fromRawEd25519Seed(eph.seed).sign(new Uint8Array(msg));
  }

  async startRecovery(account: string, newPasskey: Uint8Array, lp: LoginProof) {
    const sig = await this.recoverySig(account, "recover", newPasskey, lp.eph);
    return this.relay(account, "start_recovery", [bytes(newPasskey), bytes(lp.proof), bytes(lp.publicInputs), bytes(sig)]);
  }

  async approveRecoveryWithIdentity(account: string, newPasskey: Uint8Array, lp: LoginProof) {
    const sig = await this.recoverySig(account, "approve", newPasskey, lp.eph);
    return this.relay(account, "approve_recovery", [variant("Identity", bytes(lp.proof), bytes(lp.publicInputs), bytes(sig))]);
  }

  /** `guardian` signs with its own smart-account signer. */
  approveRecoveryAsGuardian(account: string, guardian: Signing) {
    return this.relay(account, "approve_recovery", [variant("Guardian", addr(guardian.account))], guardian);
  }

  finalizeRecovery(account: string) {
    return this.relay(account, "finalize_recovery", []);
  }

  cancelRecoveryAsOwner(owner: Signing) {
    return this.relay(owner.account, "cancel_recovery", [variant("Owner")], owner);
  }

  cancelRecoveryWithIdentity(account: string, lp: LoginProof) {
    return this.relay(account, "cancel_recovery", [variant("Identity", bytes(lp.proof), bytes(lp.publicInputs))]);
  }
}
