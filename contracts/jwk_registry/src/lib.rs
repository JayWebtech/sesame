//! JWK registry: per-issuer OIDC signing keys, maintained by an M-of-N quorum of
//! independent watchers.
//!
//! * A key becomes `Pending` once `threshold` distinct watchers submit identical
//!   `(issuer, kid, fingerprint)`, and is usable after `activation_delay_secs`.
//!   During that window the admin can cancel it.
//! * Two different fingerprints for the same `(issuer, kid)` never both
//!   activate: the second one only emits a `conflict` event for the admin.
//! * When a quorum reports a key missing from the provider's JWKS it is
//!   `Retired` and stays valid for `grace_period_secs` (tokens already issued).
//! * Keys are always looked up per issuer, so a key of issuer A never validates
//!   a token of issuer B.
//!
//! TTL policy: every write and every successful `is_valid`/`is_allowed` read
//! extends the touched persistent entries to ~30 days. Entries are small, so
//! rent stays low; anyone can also bump them with `stellar contract extend`.
#![no_std]
use sesame_shared::WebProofVerifierClient;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Bytes, BytesN, Env, String, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 7 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 30 * DAY_LEDGERS;
const MAX_WATCHERS: u32 = 16;
const MAX_AUDS: u32 = 16;
const MAX_KIDS: u32 = 32;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotWatcher = 1,
    UnknownIssuer = 2,
    IssuerExists = 3,
    InvalidThreshold = 4,
    KeyNotFound = 5,
    NotPending = 6,
    WebProofNotConfigured = 7,
    WebProofRejected = 8,
    TooManyAuds = 9,
    TooManyWatchers = 10,
    TooManyKeys = 11,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub watchers: Vec<Address>,
    pub threshold: u32,
    pub activation_delay_secs: u64,
    pub grace_period_secs: u64,
    pub web_proof_verifier: Option<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerConfig {
    pub name: String,
    pub enabled: bool,
    /// Dev/test issuers (e.g. the local Dev OIDC provider). Never enable on mainnet.
    pub is_test: bool,
    pub allowed_aud_hashes: Vec<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum KeyStatus {
    Pending,
    Active,
    Retired,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyRecord {
    pub fingerprint: BytesN<32>,
    /// Stored status; `Pending` keys report `Active` once `activates_at` passed.
    pub status: KeyStatus,
    pub submitted_at: u64,
    pub activates_at: u64,
    pub retired_at: Option<u64>,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Issuer(BytesN<32>),
    Key(BytesN<32>, String),
    /// (issuer, fingerprint) -> kid
    Fingerprint(BytesN<32>, BytesN<32>),
    Votes(BytesN<32>, String, BytesN<32>),
    MissingVotes(BytesN<32>, String),
    /// issuer -> kids with a record (pending, active or retired)
    Kids(BytesN<32>),
}

#[contractevent(topics = ["key_pending"])]
pub struct KeyPending {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub kid: String,
    pub fingerprint: BytesN<32>,
    pub activates_at: u64,
}

#[contractevent(topics = ["key_vote"])]
pub struct KeyVote {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub kid: String,
    pub fingerprint: BytesN<32>,
    pub watcher: Address,
    pub votes: u32,
}

#[contractevent(topics = ["key_conflict"])]
pub struct KeyConflict {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub kid: String,
    pub existing: BytesN<32>,
    pub proposed: BytesN<32>,
}

#[contractevent(topics = ["key_retired"])]
pub struct KeyRetired {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub kid: String,
    pub valid_until: u64,
}

#[contractevent(topics = ["key_removed"])]
pub struct KeyRemoved {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub kid: String,
}

#[contractevent(topics = ["issuer_updated"])]
pub struct IssuerUpdated {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub enabled: bool,
    pub is_test: bool,
}

#[contract]
pub struct JwkRegistry;

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn require_admin(env: &Env) -> Config {
    let c = config(env);
    c.admin.require_auth();
    c
}

fn bump(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn get_issuer(env: &Env, issuer_hash: &BytesN<32>) -> Option<IssuerConfig> {
    env.storage().persistent().get(&DataKey::Issuer(issuer_hash.clone()))
}

fn check_watchers(env: &Env, watchers: &Vec<Address>, threshold: u32) {
    if watchers.len() > MAX_WATCHERS {
        panic_with_error!(env, Error::TooManyWatchers);
    }
    // threshold must be a majority-or-more and achievable
    if threshold == 0 || threshold > watchers.len() {
        panic_with_error!(env, Error::InvalidThreshold);
    }
}

fn effective_status(env: &Env, r: &KeyRecord) -> KeyStatus {
    match r.status {
        KeyStatus::Pending if env.ledger().timestamp() >= r.activates_at => KeyStatus::Active,
        s => s,
    }
}

/// Adds `voter` to the tally; returns the number of distinct votes.
fn add_vote(env: &Env, key: &DataKey, voter: &Address) -> u32 {
    let mut votes: Vec<Address> = env.storage().persistent().get(key).unwrap_or(Vec::new(env));
    if !votes.contains(voter) {
        votes.push_back(voter.clone());
    }
    env.storage().persistent().set(key, &votes);
    bump(env, key);
    votes.len()
}

fn kids(env: &Env, issuer_hash: &BytesN<32>) -> Vec<String> {
    env.storage().persistent().get(&DataKey::Kids(issuer_hash.clone())).unwrap_or(Vec::new(env))
}

fn set_kids(env: &Env, issuer_hash: &BytesN<32>, k: &Vec<String>) {
    let key = DataKey::Kids(issuer_hash.clone());
    env.storage().persistent().set(&key, k);
    bump(env, &key);
}

/// Drops retired keys whose grace period is over, so the kid list stays bounded.
fn prune_expired(env: &Env, issuer_hash: &BytesN<32>) {
    let grace = config(env).grace_period_secs;
    let now = env.ledger().timestamp();
    for kid in kids(env, issuer_hash).iter() {
        let key = DataKey::Key(issuer_hash.clone(), kid.clone());
        if let Some(r) = env.storage().persistent().get::<_, KeyRecord>(&key) {
            if r.status == KeyStatus::Retired && now >= r.retired_at.unwrap_or(0) + grace {
                remove_key(env, issuer_hash, &kid, &r);
            }
        }
    }
}

fn remove_key(env: &Env, issuer_hash: &BytesN<32>, kid: &String, record: &KeyRecord) {
    let mut k = kids(env, issuer_hash);
    if let Some(i) = k.first_index_of(kid) {
        k.remove(i);
        set_kids(env, issuer_hash, &k);
    }
    let p = env.storage().persistent();
    p.remove(&DataKey::Key(issuer_hash.clone(), kid.clone()));
    p.remove(&DataKey::Fingerprint(issuer_hash.clone(), record.fingerprint.clone()));
    p.remove(&DataKey::MissingVotes(issuer_hash.clone(), kid.clone()));
    KeyRemoved { issuer_hash: issuer_hash.clone(), kid: kid.clone() }.publish(env);
}

fn record_key_vote(env: &Env, voter: &Address, issuer_hash: BytesN<32>, kid: String, fingerprint: BytesN<32>) -> Option<KeyStatus> {
    if get_issuer(env, &issuer_hash).is_none() {
        panic_with_error!(env, Error::UnknownIssuer);
    }
    let key = DataKey::Key(issuer_hash.clone(), kid.clone());
    if let Some(existing) = env.storage().persistent().get::<_, KeyRecord>(&key) {
        if existing.fingerprint == fingerprint {
            // Key still published: clear any half-finished "missing" tally.
            env.storage().persistent().remove(&DataKey::MissingVotes(issuer_hash, kid));
            return Some(effective_status(env, &existing));
        }
        let status = effective_status(env, &existing);
        KeyConflict { issuer_hash, kid, existing: existing.fingerprint, proposed: fingerprint }.publish(env);
        return Some(status);
    }
    let c = config(env);
    let votes_key = DataKey::Votes(issuer_hash.clone(), kid.clone(), fingerprint.clone());
    let votes = add_vote(env, &votes_key, voter);
    KeyVote { issuer_hash: issuer_hash.clone(), kid: kid.clone(), fingerprint: fingerprint.clone(), watcher: voter.clone(), votes }.publish(env);
    if votes < c.threshold {
        return None;
    }
    prune_expired(env, &issuer_hash);
    let mut k = kids(env, &issuer_hash);
    if k.len() >= MAX_KIDS {
        panic_with_error!(env, Error::TooManyKeys);
    }
    k.push_back(kid.clone());
    set_kids(env, &issuer_hash, &k);
    let now = env.ledger().timestamp();
    let record = KeyRecord {
        fingerprint: fingerprint.clone(),
        status: KeyStatus::Pending,
        submitted_at: now,
        activates_at: now + c.activation_delay_secs,
        retired_at: None,
    };
    let p = env.storage().persistent();
    p.set(&key, &record);
    bump(env, &key);
    let fp_key = DataKey::Fingerprint(issuer_hash.clone(), fingerprint.clone());
    p.set(&fp_key, &kid);
    bump(env, &fp_key);
    p.remove(&votes_key);
    KeyPending { issuer_hash, kid, fingerprint, activates_at: record.activates_at }.publish(env);
    Some(effective_status(env, &record))
}

#[contractimpl]
impl JwkRegistry {
    pub fn __constructor(
        env: Env,
        admin: Address,
        watchers: Vec<Address>,
        threshold: u32,
        activation_delay_secs: u64,
        grace_period_secs: u64,
    ) {
        check_watchers(&env, &watchers, threshold);
        env.storage().instance().set(
            &DataKey::Config,
            &Config { admin, watchers, threshold, activation_delay_secs, grace_period_secs, web_proof_verifier: None },
        );
    }

    // ------------------------------------------------------------------ admin

    pub fn add_issuer(env: Env, issuer_hash: BytesN<32>, name: String, is_test: bool, allowed_aud_hashes: Vec<BytesN<32>>) {
        require_admin(&env);
        if get_issuer(&env, &issuer_hash).is_some() {
            panic_with_error!(&env, Error::IssuerExists);
        }
        if allowed_aud_hashes.len() > MAX_AUDS {
            panic_with_error!(&env, Error::TooManyAuds);
        }
        let key = DataKey::Issuer(issuer_hash.clone());
        env.storage().persistent().set(&key, &IssuerConfig { name, enabled: true, is_test, allowed_aud_hashes });
        bump(&env, &key);
        IssuerUpdated { issuer_hash, enabled: true, is_test }.publish(&env);
    }

    pub fn set_issuer_enabled(env: Env, issuer_hash: BytesN<32>, enabled: bool) {
        require_admin(&env);
        let mut i = get_issuer(&env, &issuer_hash).unwrap_or_else(|| panic_with_error!(&env, Error::UnknownIssuer));
        i.enabled = enabled;
        let key = DataKey::Issuer(issuer_hash.clone());
        env.storage().persistent().set(&key, &i);
        bump(&env, &key);
        IssuerUpdated { issuer_hash, enabled, is_test: i.is_test }.publish(&env);
    }

    pub fn set_allowed_auds(env: Env, issuer_hash: BytesN<32>, allowed_aud_hashes: Vec<BytesN<32>>) {
        require_admin(&env);
        if allowed_aud_hashes.len() > MAX_AUDS {
            panic_with_error!(&env, Error::TooManyAuds);
        }
        let mut i = get_issuer(&env, &issuer_hash).unwrap_or_else(|| panic_with_error!(&env, Error::UnknownIssuer));
        i.allowed_aud_hashes = allowed_aud_hashes;
        let key = DataKey::Issuer(issuer_hash.clone());
        env.storage().persistent().set(&key, &i);
        bump(&env, &key);
        IssuerUpdated { issuer_hash, enabled: i.enabled, is_test: i.is_test }.publish(&env);
    }

    pub fn set_watchers(env: Env, watchers: Vec<Address>, threshold: u32) {
        let mut c = require_admin(&env);
        check_watchers(&env, &watchers, threshold);
        c.watchers = watchers;
        c.threshold = threshold;
        env.storage().instance().set(&DataKey::Config, &c);
    }

    pub fn set_web_proof_verifier(env: Env, verifier: Option<Address>) {
        let mut c = require_admin(&env);
        c.web_proof_verifier = verifier;
        env.storage().instance().set(&DataKey::Config, &c);
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        let mut c = require_admin(&env);
        c.admin = new_admin;
        env.storage().instance().set(&DataKey::Config, &c);
    }

    /// Admin veto during the activation delay (e.g. a compromised watcher quorum).
    pub fn cancel_pending(env: Env, issuer_hash: BytesN<32>, kid: String) {
        require_admin(&env);
        let key = DataKey::Key(issuer_hash.clone(), kid.clone());
        let r: KeyRecord = env.storage().persistent().get(&key).unwrap_or_else(|| panic_with_error!(&env, Error::KeyNotFound));
        if effective_status(&env, &r) != KeyStatus::Pending {
            panic_with_error!(&env, Error::NotPending);
        }
        remove_key(&env, &issuer_hash, &kid, &r);
    }

    /// Admin conflict resolution: drops a key record in any state.
    pub fn remove_key(env: Env, issuer_hash: BytesN<32>, kid: String) {
        require_admin(&env);
        let key = DataKey::Key(issuer_hash.clone(), kid.clone());
        let r: KeyRecord = env.storage().persistent().get(&key).unwrap_or_else(|| panic_with_error!(&env, Error::KeyNotFound));
        remove_key(&env, &issuer_hash, &kid, &r);
    }

    // ------------------------------------------------------------------ watchers

    /// One watcher vote for `(issuer, kid) -> fingerprint`. Returns the key's
    /// status if a record exists after this vote.
    pub fn submit_key(env: Env, watcher: Address, issuer_hash: BytesN<32>, kid: String, fingerprint: BytesN<32>) -> Option<KeyStatus> {
        watcher.require_auth();
        if !config(&env).watchers.contains(&watcher) {
            panic_with_error!(&env, Error::NotWatcher);
        }
        record_key_vote(&env, &watcher, issuer_hash, kid, fingerprint)
    }

    /// A key backed by a web proof (zkTLS) of the provider's JWKS response counts
    /// as one quorum vote cast by the verifier contract.
    /// MOCK: no web-proof verifier is deployed in v1 (see README "Limitations").
    pub fn submit_key_with_proof(env: Env, issuer_hash: BytesN<32>, kid: String, fingerprint: BytesN<32>, proof: Bytes) -> Option<KeyStatus> {
        let c = config(&env);
        let verifier = c.web_proof_verifier.unwrap_or_else(|| panic_with_error!(&env, Error::WebProofNotConfigured));
        if !WebProofVerifierClient::new(&env, &verifier).verify_key_proof(&issuer_hash, &kid, &fingerprint, &proof) {
            panic_with_error!(&env, Error::WebProofRejected);
        }
        record_key_vote(&env, &verifier, issuer_hash, kid, fingerprint)
    }

    /// One watcher vote that `kid` disappeared from the issuer's JWKS.
    pub fn report_missing(env: Env, watcher: Address, issuer_hash: BytesN<32>, kid: String) -> Option<KeyStatus> {
        watcher.require_auth();
        let c = config(&env);
        if !c.watchers.contains(&watcher) {
            panic_with_error!(&env, Error::NotWatcher);
        }
        let key = DataKey::Key(issuer_hash.clone(), kid.clone());
        let mut r: KeyRecord = env.storage().persistent().get(&key).unwrap_or_else(|| panic_with_error!(&env, Error::KeyNotFound));
        let status = effective_status(&env, &r);
        if status == KeyStatus::Retired {
            return Some(status);
        }
        let votes_key = DataKey::MissingVotes(issuer_hash.clone(), kid.clone());
        if add_vote(&env, &votes_key, &watcher) < c.threshold {
            return Some(status);
        }
        env.storage().persistent().remove(&votes_key);
        if status == KeyStatus::Pending {
            // never became usable: drop it entirely
            remove_key(&env, &issuer_hash, &kid, &r);
            return None;
        }
        let now = env.ledger().timestamp();
        r.status = KeyStatus::Retired;
        r.retired_at = Some(now);
        env.storage().persistent().set(&key, &r);
        bump(&env, &key);
        KeyRetired { issuer_hash, kid, valid_until: now + c.grace_period_secs }.publish(&env);
        Some(KeyStatus::Retired)
    }

    // ------------------------------------------------------------------ views

    pub fn is_valid(env: Env, issuer_hash: BytesN<32>, fingerprint: BytesN<32>) -> bool {
        match get_issuer(&env, &issuer_hash) {
            Some(i) if i.enabled => {}
            _ => return false,
        }
        let fp_key = DataKey::Fingerprint(issuer_hash.clone(), fingerprint.clone());
        let Some(kid) = env.storage().persistent().get::<_, String>(&fp_key) else {
            return false;
        };
        let key = DataKey::Key(issuer_hash, kid);
        let Some(r) = env.storage().persistent().get::<_, KeyRecord>(&key) else {
            return false;
        };
        if r.fingerprint != fingerprint {
            return false;
        }
        let ok = match effective_status(&env, &r) {
            KeyStatus::Active => true,
            KeyStatus::Pending => false,
            KeyStatus::Retired => {
                env.ledger().timestamp() < r.retired_at.unwrap_or(0) + config(&env).grace_period_secs
            }
        };
        if ok {
            bump(&env, &fp_key);
            bump(&env, &key);
        }
        ok
    }

    pub fn is_allowed(env: Env, issuer_hash: BytesN<32>, aud_hash: BytesN<32>) -> bool {
        match get_issuer(&env, &issuer_hash) {
            Some(i) if i.enabled && i.allowed_aud_hashes.contains(&aud_hash) => {
                bump(&env, &DataKey::Issuer(issuer_hash));
                true
            }
            _ => false,
        }
    }

    pub fn get_config(env: Env) -> Config {
        config(&env)
    }

    pub fn get_issuer(env: Env, issuer_hash: BytesN<32>) -> Option<IssuerConfig> {
        get_issuer(&env, &issuer_hash)
    }

    /// The key record with its *effective* status.
    pub fn get_key(env: Env, issuer_hash: BytesN<32>, kid: String) -> Option<KeyRecord> {
        env.storage().persistent().get::<_, KeyRecord>(&DataKey::Key(issuer_hash, kid)).map(|mut r| {
            r.status = effective_status(&env, &r);
            r
        })
    }

    /// Kids with a record for this issuer (watchers diff this against the JWKS).
    pub fn get_kids(env: Env, issuer_hash: BytesN<32>) -> Vec<String> {
        kids(&env, &issuer_hash)
    }

    pub fn get_votes(env: Env, issuer_hash: BytesN<32>, kid: String, fingerprint: BytesN<32>) -> Vec<Address> {
        env.storage().persistent().get(&DataKey::Votes(issuer_hash, kid, fingerprint)).unwrap_or(Vec::new(&env))
    }

    /// Bumps the contract instance + code TTL (callable by anyone).
    pub fn extend_ttl(env: Env, extend_to_ledgers: u32) {
        env.storage().instance().extend_ttl(extend_to_ledgers, extend_to_ledgers);
    }
}

#[cfg(test)]
mod test;
