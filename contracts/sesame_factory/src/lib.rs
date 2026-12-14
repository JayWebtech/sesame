//! Sesame factory: deterministic deployment of `sesame_account` instances and the
//! `(issuer_hash, address_seed) -> account` index that lets a new device find
//! its account after signing in with a provider.
//!
//! Privacy: `address_seed = Poseidon2(sub_hash, aud_hash, salt)` is unlinkable to
//! the real identity without the user's salt, so the index reveals only that
//! *some* identity of that issuer is linked to the account.
#![no_std]
use sesame_shared::{AccountConfig, Refs};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address, Bytes, BytesN,
    ContractExecutable, Env,
};

const DAY_LEDGERS: u32 = 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotOurAccount = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FactoryConfig {
    pub admin: Address,
    pub account_wasm_hash: BytesN<32>,
    /// Template for new accounts; `identity_index` is always this factory.
    pub refs: Refs,
    pub account_config: AccountConfig,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Account(Address),
    Index(BytesN<32>, BytesN<32>),
}

#[contractevent(topics = ["account_created"])]
pub struct AccountCreated {
    #[topic]
    pub account: Address,
    pub passkey: Bytes,
}

#[contractevent(topics = ["identity_indexed"])]
pub struct IdentityIndexed {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub address_seed: BytesN<32>,
    pub account: Address,
}

#[contractevent(topics = ["identity_unindexed"])]
pub struct IdentityUnindexed {
    #[topic]
    pub issuer_hash: BytesN<32>,
    pub address_seed: BytesN<32>,
    pub account: Address,
}

#[contract]
pub struct SesameFactory;

fn config(env: &Env) -> FactoryConfig {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn salt(env: &Env, passkey: &Bytes) -> BytesN<32> {
    env.crypto().sha256(passkey).to_bytes()
}

fn require_our_account(env: &Env, account: &Address) {
    account.require_auth();
    if !env.storage().persistent().has(&DataKey::Account(account.clone())) {
        panic_with_error!(env, Error::NotOurAccount);
    }
}

#[contractimpl]
impl SesameFactory {
    pub fn __constructor(env: Env, admin: Address, account_wasm_hash: BytesN<32>, refs: Refs, account_config: AccountConfig) {
        let mut refs = refs;
        refs.identity_index = env.current_contract_address();
        env.storage().instance().set(&DataKey::Config, &FactoryConfig { admin, account_wasm_hash, refs, account_config });
    }

    /// Deterministic address of the account for this passkey (salt = sha256(passkey key data)).
    pub fn get_account_address(env: Env, passkey: Bytes) -> Address {
        env.deployer().with_current_contract(salt(&env, &passkey)).deployed_address()
    }

    /// Deploys (or returns the already deployed) account for `passkey`. Anyone
    /// may call it: the passkey becomes the only admin, so deploying on
    /// someone's behalf grants the caller nothing.
    pub fn create_account(env: Env, passkey: Bytes) -> Address {
        let addr = Self::get_account_address(env.clone(), passkey.clone());
        let key = DataKey::Account(addr.clone());
        if env.storage().persistent().has(&key) {
            return addr;
        }
        let c = config(&env);
        let deployed = env
            .deployer()
            .with_current_contract(salt(&env, &passkey))
            .deploy_contract(ContractExecutable::Wasm(c.account_wasm_hash), (passkey.clone(), c.refs, c.account_config));
        env.storage().persistent().set(&key, &true);
        env.storage().persistent().extend_ttl(&key, 30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
        AccountCreated { account: deployed.clone(), passkey }.publish(&env);
        deployed
    }

    pub fn is_account(env: Env, account: Address) -> bool {
        env.storage().persistent().has(&DataKey::Account(account))
    }

    /// Called by an account in `link_identity`.
    pub fn register_identity(env: Env, account: Address, issuer_hash: BytesN<32>, address_seed: BytesN<32>) {
        require_our_account(&env, &account);
        let key = DataKey::Index(issuer_hash.clone(), address_seed.clone());
        env.storage().persistent().set(&key, &account);
        env.storage().persistent().extend_ttl(&key, 30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
        IdentityIndexed { issuer_hash, address_seed, account }.publish(&env);
    }

    /// Called by an account in `unlink_identity`; only removes its own entry.
    pub fn unregister_identity(env: Env, account: Address, issuer_hash: BytesN<32>, address_seed: BytesN<32>) {
        require_our_account(&env, &account);
        let key = DataKey::Index(issuer_hash.clone(), address_seed.clone());
        if env.storage().persistent().get::<_, Address>(&key) == Some(account.clone()) {
            env.storage().persistent().remove(&key);
            IdentityUnindexed { issuer_hash, address_seed, account }.publish(&env);
        }
    }

    pub fn lookup(env: Env, issuer_hash: BytesN<32>, address_seed: BytesN<32>) -> Option<Address> {
        env.storage().persistent().get(&DataKey::Index(issuer_hash, address_seed))
    }

    pub fn get_config(env: Env) -> FactoryConfig {
        config(&env)
    }

    /// Affects accounts created afterwards only.
    pub fn set_account_template(env: Env, account_wasm_hash: BytesN<32>, account_config: AccountConfig) {
        let mut c = config(&env);
        c.admin.require_auth();
        c.account_wasm_hash = account_wasm_hash;
        c.account_config = account_config;
        env.storage().instance().set(&DataKey::Config, &c);
    }

    pub fn extend_ttl(env: Env, extend_to_ledgers: u32) {
        env.storage().instance().extend_ttl(extend_to_ledgers, extend_to_ledgers);
    }
}

#[cfg(test)]
mod test;
