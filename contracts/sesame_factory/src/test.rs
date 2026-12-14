//! Factory tests against the real `sesame_account` WASM (build it first with
//! `stellar contract build`).
extern crate std;
use super::*;
use soroban_sdk::{testutils::{Address as _, Ledger}, vec, Address, Bytes, BytesN, Env, String};

mod account {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/sesame_account.wasm");
}

const VK: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/vk");
const A1_PROOF: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/alice_a_1.proof");
const A1_PI: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/alice_a_1.pi");
const A2_PROOF: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/alice_a_2.proof");
const A2_PI: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/alice_a_2.pi");
const T0: u64 = 1_800_000_000;

fn word(env: &Env, pi: &[u8], i: usize) -> BytesN<32> {
    BytesN::from_array(env, pi[i * 32..(i + 1) * 32].try_into().unwrap())
}
fn passkey(env: &Env) -> Bytes {
    let k = p256::ecdsa::SigningKey::random(&mut p256::elliptic_curve::rand_core::OsRng);
    Bytes::from_slice(env, k.verifying_key().to_encoded_point(false).as_bytes())
}

struct S<'a> {
    env: Env,
    f: SesameFactoryClient<'a>,
    admin: Address,
}

fn setup<'a>() -> S<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| l.timestamp = T0);
    let admin = Address::generate(&env);
    let w = Address::generate(&env);
    let reg_id = env.register(jwk_registry::JwkRegistry, (admin.clone(), vec![&env, w.clone()], 1u32, 0u64, 3_600u64));
    let reg = jwk_registry::JwkRegistryClient::new(&env, &reg_id);
    let iss = word(&env, A1_PI, 0);
    reg.add_issuer(&iss, &String::from_str(&env, "Dev A"), &true, &vec![&env, word(&env, A1_PI, 2)]);
    reg.submit_key(&w, &iss, &String::from_str(&env, "dev-a-1"), &word(&env, A1_PI, 1));
    let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let refs = Refs {
        webauthn_verifier: env.register(verifier_webauthn::WebauthnVerifierContract, ()),
        ed25519_verifier: env.register(verifier_ed25519::Ed25519VerifierContract, ()),
        spending_limit_policy: env.register(policy_spending_limit::SpendingLimitPolicyContract, ()),
        jwk_registry: reg_id,
        zk_verifier: env.register(zk_verifier::ZkVerifier, (Bytes::from_slice(&env, VK),)),
        identity_index: admin.clone(), // replaced by the factory's own address
        session_token: token,
    };
    let cfg = AccountConfig {
        max_session_secs: 86_400,
        recovery_delay_secs: 120,
        session_spend_limit: 1_000_000_000,
        session_period_ledgers: 17_280,
        fast_recovery_approvals: 2,
    };
    let wasm = env.deployer().upload_contract_wasm(account::WASM);
    let id = env.register(SesameFactory, (admin.clone(), wasm, refs, cfg));
    S { f: SesameFactoryClient::new(&env, &id), env, admin }
}

#[test]
fn deterministic_idempotent_deployment() {
    let s = setup();
    let pk = passkey(&s.env);
    let predicted = s.f.get_account_address(&pk);
    let a = s.f.create_account(&pk);
    assert_eq!(a, predicted);
    assert_eq!(s.f.create_account(&pk), a, "second call returns the same account");
    assert!(s.f.is_account(&a));
    let acc = account::Client::new(&s.env, &a);
    assert_eq!(acc.get_refs().identity_index, s.f.address);
    assert_ne!(s.f.create_account(&passkey(&s.env)), a);
}

#[test]
fn link_through_wasm_account_updates_index() {
    let s = setup();
    let a = s.f.create_account(&passkey(&s.env));
    let acc = account::Client::new(&s.env, &a);
    let iss = word(&s.env, A1_PI, 0);
    let seed = word(&s.env, A1_PI, 3);
    assert_eq!(s.f.lookup(&iss, &seed), None);
    acc.link_identity(&Bytes::from_slice(&s.env, A1_PROOF), &Bytes::from_slice(&s.env, A1_PI));
    assert_eq!(s.f.lookup(&iss, &seed), Some(a.clone()));

    s.env.cost_estimate().budget().reset_default();
    acc.activate_session(&Bytes::from_slice(&s.env, A2_PROOF), &Bytes::from_slice(&s.env, A2_PI));
    std::println!(
        "activate_session via wasm account: cpu_insns={} mem_bytes={}",
        s.env.cost_estimate().budget().cpu_instruction_cost(),
        s.env.cost_estimate().budget().memory_bytes_cost()
    );
    s.env.cost_estimate().budget().reset_unlimited();

    acc.unlink_identity(&iss);
    assert_eq!(s.f.lookup(&iss, &seed), None);
}

#[test]
fn only_factory_accounts_may_write_the_index() {
    let s = setup();
    let outsider = Address::generate(&s.env);
    let r = s.f.try_register_identity(&outsider, &word(&s.env, A1_PI, 0), &word(&s.env, A1_PI, 3));
    assert!(std::format!("{:?}", r.err()).contains("Error(Contract, #1)"));
}

#[test]
fn unregister_only_removes_own_entry() {
    let s = setup();
    let a = s.f.create_account(&passkey(&s.env));
    let b = s.f.create_account(&passkey(&s.env));
    let (iss, seed) = (word(&s.env, A1_PI, 0), word(&s.env, A1_PI, 3));
    s.f.register_identity(&a, &iss, &seed);
    s.f.unregister_identity(&b, &iss, &seed);
    assert_eq!(s.f.lookup(&iss, &seed), Some(a));
}

#[test]
fn template_update_is_admin_only() {
    let s = setup();
    let c = s.f.get_config();
    s.env.set_auths(&[]);
    assert!(s.f.try_set_account_template(&c.account_wasm_hash, &c.account_config).is_err());
    assert_eq!(c.admin, s.admin);
}
