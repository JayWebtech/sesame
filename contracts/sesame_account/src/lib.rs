//! Sesame smart account: an OpenZeppelin `stellar-accounts` smart account with
//!
//! * a passkey (WebAuthn / secp256r1) admin rule,
//! * zero or more linked OIDC identities (one per issuer), proven with ZK proofs
//!   of an ID token and never revealed on-chain,
//! * short-lived session keys installed by `activate_session` (proof = authorization),
//!   scoped to one token contract and capped by a spending-limit policy,
//! * time-delayed, cancellable recovery to a new passkey, with optional
//!   guardians and a fast path when enough independent approvals arrive.
//!
//! Proof checks happen in this order and fail closed: identity linked and
//! seed/aud match -> registry allows aud and key -> expiry window -> ephemeral key
//! unused -> zk proof verifies.
#![no_std]
pub use sesame_shared::{AccountConfig, Refs};
use sesame_shared::{parse_public_inputs, IdentityIndexClient, JwkRegistryClient, ProofClaims, ZkVerifierClient};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    panic_with_error, symbol_short,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, Val, Vec,
};
use stellar_accounts::{
    policies::spending_limit::SpendingLimitAccountParams,
    smart_account::{
        self as sa, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, ExecutionEntryPoint, Signer, SmartAccount,
        SmartAccountError, SmartAccountStorageKey,
    },
    verifiers::VerifierClient,
};

const DAY_LEDGERS: u32 = 17_280;
const MAX_GUARDIANS: u32 = 5;
const MAX_SESSIONS: u32 = 8;
const MAX_SESSION_SECS_CAP: u64 = 7 * 86_400;
/// Conservative ledger close time used to turn a unix expiry into a ledger
/// bound for the OZ rule. The exact expiry is enforced in `__check_auth`.
const SECS_PER_LEDGER: u64 = 5;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    IdentityNotLinked = 100,
    IdentityAlreadyLinked = 101,
    IdentityMismatch = 102,
    AudNotAllowed = 103,
    KeyNotValid = 104,
    ProofExpired = 105,
    ExpiryTooFar = 106,
    EphemeralKeyUsed = 107,
    InvalidProof = 108,
    MalformedPublicInputs = 109,
    SessionNotFound = 110,
    SessionExpired = 111,
    RecoveryPending = 112,
    NoPendingRecovery = 113,
    RecoveryNotReady = 114,
    NotGuardian = 115,
    AlreadyApproved = 116,
    SameIdentity = 117,
    TooManyGuardians = 118,
    GuardianExists = 119,
    TooManySessions = 120,
    InvalidConfig = 121,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Identity {
    pub aud_hash: BytesN<32>,
    pub address_seed: BytesN<32>,
    pub linked_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Session {
    pub issuer_hash: BytesN<32>,
    pub valid_until: u64,
    pub rule_id: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Approval {
    Identity(BytesN<32>),
    Guardian(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingRecovery {
    pub new_passkey: Bytes,
    pub started_at: u64,
    pub executes_at: u64,
    pub via_issuer: BytesN<32>,
    pub approvals: Vec<Approval>,
}

/// How a second party approves a pending recovery.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RecoveryApproval {
    Guardian(Address),
    /// (proof, public_inputs, ed25519 signature of the ephemeral key over
    /// `recovery_digest("approve", new_passkey)`)
    Identity(Bytes, Bytes, BytesN<64>),
}

/// Who cancels a pending recovery.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CancelAuth {
    /// The current passkey (admin rule).
    Owner,
    Guardian(Address),
    /// A fresh proof from a linked identity *other than* the one that started it.
    Identity(Bytes, Bytes),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SecurityStatus {
    pub identities: Map<BytesN<32>, Identity>,
    pub guardians: Vec<Address>,
    pub sessions: Map<BytesN<32>, Session>,
    pub recovery_pending: bool,
    pub admin_rules: Vec<u32>,
    pub config: AccountConfig,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Refs,
    Config,
    AdminRules,
    ExtraRules,
    Identities,
    Guardians,
    Sessions,
    Pending,
    /// ephemeral public key -> its proof's max_valid_until (replay protection)
    UsedEph(BytesN<32>),
}

// ---------------------------------------------------------------- events

#[contractevent(topics = ["identity_linked"])]
pub struct IdentityLinked {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub address_seed: BytesN<32>,
}
#[contractevent(topics = ["identity_unlinked"])]
pub struct IdentityUnlinked {
    #[topic]
    pub issuer_hash: BytesN<32>,
}
#[contractevent(topics = ["session_activated"])]
pub struct SessionActivated {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub eph_pubkey: BytesN<32>,
    pub valid_until: u64,
    pub rule_id: u32,
}
#[contractevent(topics = ["session_revoked"])]
pub struct SessionRevoked {
    pub eph_pubkey: BytesN<32>,
}
#[contractevent(topics = ["guardian_added"])]
pub struct GuardianAdded {
    pub guardian: Address,
}
#[contractevent(topics = ["guardian_removed"])]
pub struct GuardianRemoved {
    pub guardian: Address,
}
#[contractevent(topics = ["recovery_started"])]
pub struct RecoveryStarted {
    #[topic]
    pub via_issuer: BytesN<32>,
    pub new_passkey: Bytes,
    pub executes_at: u64,
}
#[contractevent(topics = ["recovery_approved"])]
pub struct RecoveryApproved {
    pub approval: Approval,
    pub approvals: u32,
}
#[contractevent(topics = ["recovery_cancelled"])]
pub struct RecoveryCancelled {
    pub by: Symbol,
}
#[contractevent(topics = ["recovery_finalized"])]
pub struct RecoveryFinalized {
    pub admin_rule_id: u32,
    pub fast: bool,
}

// ---------------------------------------------------------------- storage helpers

fn refs(env: &Env) -> Refs {
    env.storage().instance().get(&DataKey::Refs).unwrap()
}
fn config(env: &Env) -> AccountConfig {
    env.storage().instance().get(&DataKey::Config).unwrap()
}
fn get_vec<T: soroban_sdk::TryFromVal<Env, Val> + soroban_sdk::IntoVal<Env, Val>>(env: &Env, k: &DataKey) -> Vec<T> {
    env.storage().instance().get(k).unwrap_or(Vec::new(env))
}
fn identities(env: &Env) -> Map<BytesN<32>, Identity> {
    env.storage().instance().get(&DataKey::Identities).unwrap_or(Map::new(env))
}
fn sessions(env: &Env) -> Map<BytesN<32>, Session> {
    env.storage().instance().get(&DataKey::Sessions).unwrap_or(Map::new(env))
}
fn pending(env: &Env) -> Option<PendingRecovery> {
    env.storage().instance().get(&DataKey::Pending)
}
/// Extends only this account's instance entry. `storage().instance().extend_ttl`
/// would also extend the shared 63 KB code entry and charge the user its rent
/// (~34 XLM measured on testnet); the operator extends code TTL instead
/// (`stellar contract extend --wasm-hash`, see docs/deployments.md).
fn bump_instance(env: &Env) {
    env.deployer().extend_ttl_for_contract_instance(env.current_contract_address(), 7 * DAY_LEDGERS, 30 * DAY_LEDGERS);
}
fn require_owner(env: &Env) {
    env.current_contract_address().require_auth();
}
fn rule_exists(env: &Env, id: u32) -> bool {
    env.storage().persistent().has(&SmartAccountStorageKey::ContextRuleData(id))
}
fn remove_rule_if_exists(env: &Env, id: u32) {
    if rule_exists(env, id) {
        sa::remove_context_rule(env, id);
    }
}

fn validate_config(env: &Env, c: &AccountConfig) {
    if c.max_session_secs == 0
        || c.max_session_secs > MAX_SESSION_SECS_CAP
        || c.recovery_delay_secs == 0
        || c.session_spend_limit <= 0
        || c.session_period_ledgers == 0
    {
        panic_with_error!(env, Error::InvalidConfig);
    }
}

/// The 32-byte message an ephemeral key signs to bind a recovery action to a
/// specific new passkey on this specific account (contract addresses are
/// network-specific, so this is also bound to the network).
pub fn recovery_digest(env: &Env, action: Symbol, new_passkey: &Bytes) -> Bytes {
    let preimage = (env.current_contract_address(), action, new_passkey.clone()).to_xdr(env);
    env.crypto().sha256(&preimage).into()
}

/// Proof checks shared by every identity-authorized entry point.
fn check_proof(env: &Env, proof: &Bytes, public_inputs: &Bytes, linking: bool) -> ProofClaims {
    let r = refs(env);
    let cfg = config(env);
    let c = parse_public_inputs(env, public_inputs)
        .unwrap_or_else(|| panic_with_error!(env, Error::MalformedPublicInputs));

    // 1. identity
    let ids = identities(env);
    match (linking, ids.get(c.issuer_hash.clone())) {
        (true, Some(_)) => panic_with_error!(env, Error::IdentityAlreadyLinked),
        (true, None) => {}
        (false, None) => panic_with_error!(env, Error::IdentityNotLinked),
        (false, Some(id)) => {
            if id.address_seed != c.address_seed || id.aud_hash != c.aud_hash {
                panic_with_error!(env, Error::IdentityMismatch)
            }
        }
    }
    // 2. registry: client id allowed for this issuer, and the JWK is current
    let reg = JwkRegistryClient::new(env, &r.jwk_registry);
    if !reg.is_allowed(&c.issuer_hash, &c.aud_hash) {
        panic_with_error!(env, Error::AudNotAllowed);
    }
    if !reg.is_valid(&c.issuer_hash, &c.jwk_fingerprint) {
        panic_with_error!(env, Error::KeyNotValid);
    }
    // 3. expiry window
    let now = env.ledger().timestamp();
    if c.max_valid_until <= now {
        panic_with_error!(env, Error::ProofExpired);
    }
    if c.max_valid_until > now + cfg.max_session_secs {
        panic_with_error!(env, Error::ExpiryTooFar);
    }
    // 4. replay protection
    let used = DataKey::UsedEph(c.eph_pubkey.clone());
    if env.storage().persistent().has(&used) {
        panic_with_error!(env, Error::EphemeralKeyUsed);
    }
    // 5. the proof itself
    if !ZkVerifierClient::new(env, &r.zk_verifier).verify(proof, public_inputs) {
        panic_with_error!(env, Error::InvalidProof);
    }
    env.storage().persistent().set(&used, &c.max_valid_until);
    // keep the marker at least until the proof expires (+1 day margin)
    let ttl = ((c.max_valid_until - now) / SECS_PER_LEDGER) as u32 + DAY_LEDGERS;
    env.storage().persistent().extend_ttl(&used, ttl, ttl);
    c
}

fn prune_sessions(env: &Env) -> Map<BytesN<32>, Session> {
    let now = env.ledger().timestamp();
    let mut s = sessions(env);
    for (k, v) in s.clone().iter() {
        if v.valid_until <= now {
            remove_rule_if_exists(env, v.rule_id);
            s.remove(k);
        }
    }
    s
}

fn install_session(env: &Env, c: &ProofClaims) -> u32 {
    let r = refs(env);
    let cfg = config(env);
    let mut s = prune_sessions(env);
    if s.len() >= MAX_SESSIONS {
        panic_with_error!(env, Error::TooManySessions);
    }
    let signer = Signer::External(r.ed25519_verifier.clone(), c.eph_pubkey.clone().into());
    let mut policies: Map<Address, Val> = Map::new(env);
    policies.set(
        r.spending_limit_policy.clone(),
        SpendingLimitAccountParams {
            spending_limit: cfg.session_spend_limit,
            period_ledgers: cfg.session_period_ledgers,
        }
        .into_val(env),
    );
    let now = env.ledger().timestamp();
    let ledgers = ((c.max_valid_until - now) / SECS_PER_LEDGER) as u32 + 1;
    let rule = sa::add_context_rule(
        env,
        &ContextRuleType::CallContract(r.session_token.clone()),
        &String::from_str(env, "session"),
        Some(env.ledger().sequence() + ledgers),
        &Vec::from_array(env, [signer]),
        &policies,
    );
    s.set(c.eph_pubkey.clone(), Session { issuer_hash: c.issuer_hash.clone(), valid_until: c.max_valid_until, rule_id: rule.id });
    env.storage().instance().set(&DataKey::Sessions, &s);
    SessionActivated { issuer_hash: c.issuer_hash.clone(), eph_pubkey: c.eph_pubkey.clone(), valid_until: c.max_valid_until, rule_id: rule.id }
        .publish(env);
    rule.id
}

fn add_admin_rule(env: &Env, passkey: &Bytes) -> u32 {
    let r = refs(env);
    let signer = Signer::External(r.webauthn_verifier, passkey.clone());
    let rule = sa::add_context_rule(
        env,
        &ContextRuleType::Default,
        &String::from_str(env, "passkey"),
        None,
        &Vec::from_array(env, [signer]),
        &Map::new(env),
    );
    let mut admins: Vec<u32> = get_vec(env, &DataKey::AdminRules);
    admins.push_back(rule.id);
    env.storage().instance().set(&DataKey::AdminRules, &admins);
    rule.id
}

fn approvals_reach_fast_path(env: &Env, p: &PendingRecovery) -> bool {
    let need = config(env).fast_recovery_approvals;
    need > 0 && p.approvals.len() >= need
}

/// Replaces every signer rule with a single admin rule for the new passkey and
/// drops all sessions. Linked identities and guardians are kept.
fn execute_recovery(env: &Env, p: PendingRecovery, fast: bool) {
    for id in get_vec::<u32>(env, &DataKey::AdminRules).iter() {
        remove_rule_if_exists(env, id);
    }
    for id in get_vec::<u32>(env, &DataKey::ExtraRules).iter() {
        remove_rule_if_exists(env, id);
    }
    for (_, s) in sessions(env).iter() {
        remove_rule_if_exists(env, s.rule_id);
    }
    let inst = env.storage().instance();
    inst.set(&DataKey::AdminRules, &Vec::<u32>::new(env));
    inst.set(&DataKey::ExtraRules, &Vec::<u32>::new(env));
    inst.set(&DataKey::Sessions, &Map::<BytesN<32>, Session>::new(env));
    inst.remove(&DataKey::Pending);
    let id = add_admin_rule(env, &p.new_passkey);
    RecoveryFinalized { admin_rule_id: id, fast }.publish(env);
}

fn require_guardian(env: &Env, g: &Address) {
    if !get_vec::<Address>(env, &DataKey::Guardians).contains(g) {
        panic_with_error!(env, Error::NotGuardian);
    }
    g.require_auth();
}

#[contract]
pub struct SesameAccount;

#[contractimpl]
impl SesameAccount {
    pub fn __constructor(env: Env, passkey: Bytes, refs: Refs, config: AccountConfig) {
        validate_config(&env, &config);
        // rejects malformed passkey key data
        VerifierClient::new(&env, &refs.webauthn_verifier).canonicalize_key(&passkey.clone().into_val(&env));
        env.storage().instance().set(&DataKey::Refs, &refs);
        env.storage().instance().set(&DataKey::Config, &config);
        add_admin_rule(&env, &passkey);
    }

    // ------------------------------------------------------------ identities

    /// Links an OIDC identity (one per issuer). Requires the passkey.
    pub fn link_identity(env: Env, proof: Bytes, public_inputs: Bytes) -> BytesN<32> {
        require_owner(&env);
        let c = check_proof(&env, &proof, &public_inputs, true);
        let mut ids = identities(&env);
        ids.set(
            c.issuer_hash.clone(),
            Identity { aud_hash: c.aud_hash.clone(), address_seed: c.address_seed.clone(), linked_at: env.ledger().timestamp() },
        );
        env.storage().instance().set(&DataKey::Identities, &ids);
        IdentityIndexClient::new(&env, &refs(&env).identity_index).register_identity(
            &env.current_contract_address(),
            &c.issuer_hash,
            &c.address_seed,
        );
        bump_instance(&env);
        IdentityLinked { issuer_hash: c.issuer_hash.clone(), address_seed: c.address_seed }.publish(&env);
        c.issuer_hash
    }

    pub fn unlink_identity(env: Env, issuer_hash: BytesN<32>) {
        require_owner(&env);
        let mut ids = identities(&env);
        let id = ids.get(issuer_hash.clone()).unwrap_or_else(|| panic_with_error!(&env, Error::IdentityNotLinked));
        ids.remove(issuer_hash.clone());
        env.storage().instance().set(&DataKey::Identities, &ids);
        IdentityIndexClient::new(&env, &refs(&env).identity_index).unregister_identity(
            &env.current_contract_address(),
            &issuer_hash,
            &id.address_seed,
        );
        IdentityUnlinked { issuer_hash }.publish(&env);
    }

    // ------------------------------------------------------------ guardians

    pub fn add_guardian(env: Env, guardian: Address) {
        require_owner(&env);
        let mut g: Vec<Address> = get_vec(&env, &DataKey::Guardians);
        if g.contains(&guardian) {
            panic_with_error!(&env, Error::GuardianExists);
        }
        if g.len() >= MAX_GUARDIANS {
            panic_with_error!(&env, Error::TooManyGuardians);
        }
        if guardian == env.current_contract_address() {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        g.push_back(guardian.clone());
        env.storage().instance().set(&DataKey::Guardians, &g);
        GuardianAdded { guardian }.publish(&env);
    }

    pub fn remove_guardian(env: Env, guardian: Address) {
        require_owner(&env);
        let mut g: Vec<Address> = get_vec(&env, &DataKey::Guardians);
        let i = g.first_index_of(&guardian).unwrap_or_else(|| panic_with_error!(&env, Error::NotGuardian));
        g.remove(i);
        env.storage().instance().set(&DataKey::Guardians, &g);
        GuardianRemoved { guardian }.publish(&env);
    }

    // ------------------------------------------------------------ sessions

    /// Installs a session key from a fresh identity proof. No signature is
    /// required: the proof is the authorization, and it is bound to the
    /// ephemeral key, so front-running only installs the user's own key.
    pub fn activate_session(env: Env, proof: Bytes, public_inputs: Bytes) -> u32 {
        let c = check_proof(&env, &proof, &public_inputs, false);
        bump_instance(&env);
        install_session(&env, &c)
    }

    pub fn revoke_session(env: Env, eph_pubkey: BytesN<32>) {
        require_owner(&env);
        let mut s = sessions(&env);
        let sess = s.get(eph_pubkey.clone()).unwrap_or_else(|| panic_with_error!(&env, Error::SessionNotFound));
        remove_rule_if_exists(&env, sess.rule_id);
        s.remove(eph_pubkey.clone());
        env.storage().instance().set(&DataKey::Sessions, &s);
        SessionRevoked { eph_pubkey }.publish(&env);
    }

    // ------------------------------------------------------------ recovery

    /// Starts a time-delayed recovery to `new_passkey`. The ephemeral key of the
    /// proof must sign `recovery_digest("recover", new_passkey)`.
    pub fn start_recovery(env: Env, new_passkey: Bytes, proof: Bytes, public_inputs: Bytes, signature: BytesN<64>) -> PendingRecovery {
        if pending(&env).is_some() {
            panic_with_error!(&env, Error::RecoveryPending);
        }
        VerifierClient::new(&env, &refs(&env).webauthn_verifier).canonicalize_key(&new_passkey.clone().into_val(&env));
        let c = check_proof(&env, &proof, &public_inputs, false);
        env.crypto().ed25519_verify(&c.eph_pubkey, &recovery_digest(&env, symbol_short!("recover"), &new_passkey), &signature);
        let now = env.ledger().timestamp();
        let p = PendingRecovery {
            new_passkey: new_passkey.clone(),
            started_at: now,
            executes_at: now + config(&env).recovery_delay_secs,
            via_issuer: c.issuer_hash.clone(),
            approvals: Vec::from_array(&env, [Approval::Identity(c.issuer_hash.clone())]),
        };
        RecoveryStarted { via_issuer: c.issuer_hash, new_passkey, executes_at: p.executes_at }.publish(&env);
        bump_instance(&env);
        if approvals_reach_fast_path(&env, &p) {
            execute_recovery(&env, p.clone(), true);
        } else {
            env.storage().instance().set(&DataKey::Pending, &p);
        }
        p
    }

    /// Adds an independent approval (another linked identity or a guardian).
    /// Returns true when the fast-recovery policy executed the recovery.
    pub fn approve_recovery(env: Env, approval: RecoveryApproval) -> bool {
        let mut p = pending(&env).unwrap_or_else(|| panic_with_error!(&env, Error::NoPendingRecovery));
        let a = match approval {
            RecoveryApproval::Guardian(g) => {
                require_guardian(&env, &g);
                Approval::Guardian(g)
            }
            RecoveryApproval::Identity(proof, pi, sig) => {
                let c = check_proof(&env, &proof, &pi, false);
                env.crypto().ed25519_verify(&c.eph_pubkey, &recovery_digest(&env, symbol_short!("approve"), &p.new_passkey), &sig);
                Approval::Identity(c.issuer_hash)
            }
        };
        if p.approvals.contains(&a) {
            panic_with_error!(&env, Error::AlreadyApproved);
        }
        p.approvals.push_back(a.clone());
        RecoveryApproved { approval: a, approvals: p.approvals.len() }.publish(&env);
        if approvals_reach_fast_path(&env, &p) {
            execute_recovery(&env, p, true);
            return true;
        }
        env.storage().instance().set(&DataKey::Pending, &p);
        false
    }

    pub fn cancel_recovery(env: Env, by: CancelAuth) {
        let p = pending(&env).unwrap_or_else(|| panic_with_error!(&env, Error::NoPendingRecovery));
        let who = match by {
            CancelAuth::Owner => {
                require_owner(&env);
                symbol_short!("owner")
            }
            CancelAuth::Guardian(g) => {
                require_guardian(&env, &g);
                symbol_short!("guardian")
            }
            CancelAuth::Identity(proof, pi) => {
                let c = check_proof(&env, &proof, &pi, false);
                if c.issuer_hash == p.via_issuer {
                    panic_with_error!(&env, Error::SameIdentity);
                }
                symbol_short!("identity")
            }
        };
        env.storage().instance().remove(&DataKey::Pending);
        RecoveryCancelled { by: who }.publish(&env);
    }

    /// Callable by anyone (e.g. the relayer) once the delay has passed.
    pub fn finalize_recovery(env: Env) {
        let p = pending(&env).unwrap_or_else(|| panic_with_error!(&env, Error::NoPendingRecovery));
        if env.ledger().timestamp() < p.executes_at {
            panic_with_error!(&env, Error::RecoveryNotReady);
        }
        execute_recovery(&env, p, false);
        bump_instance(&env);
    }

    // ------------------------------------------------------------ views

    pub fn get_security_status(env: Env) -> SecurityStatus {
        SecurityStatus {
            identities: identities(&env),
            guardians: get_vec(&env, &DataKey::Guardians),
            sessions: sessions(&env),
            recovery_pending: pending(&env).is_some(),
            admin_rules: get_vec(&env, &DataKey::AdminRules),
            config: config(&env),
        }
    }

    pub fn get_pending_recovery(env: Env) -> Option<PendingRecovery> {
        pending(&env)
    }

    pub fn get_refs(env: Env) -> Refs {
        refs(&env)
    }

    pub fn is_eph_used(env: Env, eph_pubkey: BytesN<32>) -> bool {
        env.storage().persistent().has(&DataKey::UsedEph(eph_pubkey))
    }

    pub fn recovery_message(env: Env, action: Symbol, new_passkey: Bytes) -> Bytes {
        recovery_digest(&env, action, &new_passkey)
    }
}

#[contractimpl]
impl CustomAccountInterface for SesameAccount {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        // Session keys must be known and unexpired (exact unix-time expiry; the
        // OZ rule's ledger-based `valid_until` is only a coarse backstop).
        let ed = refs(&env).ed25519_verifier;
        let s = sessions(&env);
        let now = env.ledger().timestamp();
        for signer in signatures.signers.keys() {
            if let Signer::External(verifier, key) = signer {
                if verifier == ed {
                    let k = BytesN::<32>::try_from(key).unwrap_or_else(|_| panic_with_error!(&env, Error::SessionNotFound));
                    match s.get(k) {
                        Some(sess) if sess.valid_until > now => {}
                        Some(_) => panic_with_error!(&env, Error::SessionExpired),
                        None => panic_with_error!(&env, Error::SessionNotFound),
                    }
                }
            }
        }
        sa::do_check_auth(&env, &signature_payload, &signatures, &auth_contexts)
    }
}

/// Full OpenZeppelin smart-account API (Smart Account Kit compatible). Rules the
/// owner adds by hand are tracked so that recovery can wipe them.
#[contractimpl(contracttrait)]
impl SmartAccount for SesameAccount {
    fn add_context_rule(
        e: &Env,
        context_type: ContextRuleType,
        name: String,
        valid_until: Option<u32>,
        signers: Vec<Signer>,
        policies: Map<Address, Val>,
    ) -> ContextRule {
        e.current_contract_address().require_auth();
        let rule = sa::add_context_rule(e, &context_type, &name, valid_until, &signers, &policies);
        let mut extra: Vec<u32> = get_vec(e, &DataKey::ExtraRules);
        extra.push_back(rule.id);
        e.storage().instance().set(&DataKey::ExtraRules, &extra);
        rule
    }
}

#[contractimpl(contracttrait)]
impl ExecutionEntryPoint for SesameAccount {}

#[cfg(test)]
mod test;
