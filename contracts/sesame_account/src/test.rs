//! Integration tests with real UltraHonk proofs (circuits/oidc_jwt/fixtures, TEST
//! dev-issuer tokens), real registry/verifier/policy contracts, real ed25519
//! session signatures and a real WebAuthn (P-256) passkey signature.
extern crate std;
use super::*;
use ed25519_dalek::{Signer as _, SigningKey};
use p256::ecdsa::{Signature as P256Sig, SigningKey as P256Key};
use soroban_sdk::{
    auth::ContractContext,
    contract, contractimpl, map,
    testutils::{Address as _, BytesN as _, Ledger},
    token, vec,
};
use stellar_accounts::verifiers::webauthn::WebAuthnSigData;

macro_rules! fx {
    ($n:literal) => {
        Fx {
            proof: include_bytes!(concat!("../../../circuits/oidc_jwt/fixtures/", $n, ".proof")),
            pi: include_bytes!(concat!("../../../circuits/oidc_jwt/fixtures/", $n, ".pi")),
            sk: include_bytes!(concat!("../../../circuits/oidc_jwt/fixtures/", $n, ".eph_sk")),
        }
    };
}
struct Fx {
    proof: &'static [u8],
    pi: &'static [u8],
    sk: &'static [u8],
}
const A1: Fx = fx!("alice_a_1");
const A2: Fx = fx!("alice_a_2");
const A3: Fx = fx!("alice_a_3");
const A_LONG: Fx = fx!("alice_a_long");
const A_OTHERAUD: Fx = fx!("alice_a_otheraud");
const B1: Fx = fx!("alice_b_1");
const B2: Fx = fx!("alice_b_2");
const MALLORY: Fx = fx!("mallory_a_1");
const VK: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/vk");
const T0: u64 = 1_800_000_000;
const LIMIT: i128 = 100_0000000;

// identity index test double (the real factory is tested in sesame_factory)
#[contract]
struct IndexDouble;
#[contractimpl]
impl IndexDouble {
    pub fn register_identity(e: Env, account: Address, issuer: BytesN<32>, seed: BytesN<32>) {
        account.require_auth();
        e.storage().persistent().set(&(issuer, seed), &account);
    }
    pub fn unregister_identity(e: Env, account: Address, issuer: BytesN<32>, seed: BytesN<32>) {
        account.require_auth();
        e.storage().persistent().remove(&(issuer, seed));
    }
    pub fn lookup(e: Env, issuer: BytesN<32>, seed: BytesN<32>) -> Option<Address> {
        e.storage().persistent().get(&(issuer, seed))
    }
}

struct S<'a> {
    env: Env,
    acc: SesameAccountClient<'a>,
    reg: jwk_registry::JwkRegistryClient<'a>,
    refs: Refs,
    w: [Address; 2],
    passkey_sk: P256Key,
}

fn b(env: &Env, s: &[u8]) -> Bytes {
    Bytes::from_slice(env, s)
}
fn word(env: &Env, pi: &[u8], i: usize) -> BytesN<32> {
    BytesN::from_array(env, pi[i * 32..(i + 1) * 32].try_into().unwrap())
}
fn p256_pub(env: &Env, k: &P256Key) -> Bytes {
    b(env, k.verifying_key().to_encoded_point(false).as_bytes())
}
fn eph_sk(fx: &Fx) -> SigningKey {
    SigningKey::from_bytes(fx.sk.try_into().unwrap())
}
fn eph_pub(env: &Env, fx: &Fx) -> BytesN<32> {
    BytesN::from_array(env, &eph_sk(fx).verifying_key().to_bytes())
}

fn setup<'a>(fast: u32) -> S<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.timestamp = T0 - 120;
        l.sequence_number = 1_000;
    });
    let admin = Address::generate(&env);
    let w = [Address::generate(&env), Address::generate(&env)];
    let reg_id = env.register(
        jwk_registry::JwkRegistry,
        (admin.clone(), vec![&env, w[0].clone(), w[1].clone()], 2u32, 60u64, 3_600u64),
    );
    let reg = jwk_registry::JwkRegistryClient::new(&env, &reg_id);
    for (fx, name, kid) in [(&A1, "Dev A", "dev-a-1"), (&B1, "Dev B", "dev-b-1")] {
        let iss = word(&env, fx.pi, 0);
        reg.add_issuer(&iss, &String::from_str(&env, name), &true, &vec![&env, word(&env, fx.pi, 2)]);
        for wi in &w {
            reg.submit_key(wi, &iss, &String::from_str(&env, kid), &word(&env, fx.pi, 1));
        }
    }
    env.ledger().with_mut(|l| l.timestamp = T0);

    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    let refs = Refs {
        webauthn_verifier: env.register(verifier_webauthn::WebauthnVerifierContract, ()),
        ed25519_verifier: env.register(verifier_ed25519::Ed25519VerifierContract, ()),
        spending_limit_policy: env.register(policy_spending_limit::SpendingLimitPolicyContract, ()),
        jwk_registry: reg_id,
        zk_verifier: env.register(zk_verifier::ZkVerifier, (b(&env, VK),)),
        identity_index: env.register(IndexDouble, ()),
        session_token: token.clone(),
    };
    let config = AccountConfig {
        max_session_secs: 86_400,
        recovery_delay_secs: 120,
        session_spend_limit: LIMIT,
        session_period_ledgers: 17_280,
        fast_recovery_approvals: fast,
    };
    let passkey_sk = P256Key::random(&mut p256::elliptic_curve::rand_core::OsRng);
    let acc_id = env.register(SesameAccount, (p256_pub(&env, &passkey_sk), refs.clone(), config));
    token::StellarAssetClient::new(&env, &token).mint(&acc_id, &(1_000 * 10_000_000));
    S { acc: SesameAccountClient::new(&env, &acc_id), env, reg, refs, w, passkey_sk }
}

fn link(s: &S, fx: &Fx) -> BytesN<32> {
    s.acc.link_identity(&b(&s.env, fx.proof), &b(&s.env, fx.pi))
}
fn activate(s: &S, fx: &Fx) -> u32 {
    s.acc.activate_session(&b(&s.env, fx.proof), &b(&s.env, fx.pi))
}
fn err<T, E: core::fmt::Debug>(r: Result<T, E>) -> std::string::String {
    match r {
        Ok(_) => panic!("expected an error"),
        Err(e) => std::format!("{e:?}"),
    }
}
fn assert_contract_err<T, E: core::fmt::Debug>(r: Result<T, E>, code: Error) {
    let msg = err(r);
    let want = std::format!("Error(Contract, #{})", code as u32);
    assert!(msg.contains(&want), "expected {want}, got {msg}");
}
fn advance(s: &S, secs: u64) {
    s.env.ledger().with_mut(|l| {
        l.timestamp += secs;
        l.sequence_number += (secs / 5) as u32;
    });
}
fn transfer_ctx(s: &S, to: &Address, amount: i128) -> Context {
    Context::Contract(ContractContext {
        contract: s.refs.session_token.clone(),
        fn_name: Symbol::new(&s.env, "transfer"),
        args: vec![&s.env, s.acc.address.clone().into_val(&s.env), to.into_val(&s.env), amount.into_val(&s.env)],
    })
}
fn self_ctx(s: &S, fn_name: &str, args: Vec<Val>) -> Context {
    Context::Contract(ContractContext { contract: s.acc.address.clone(), fn_name: Symbol::new(&s.env, fn_name), args })
}
fn digest(s: &S, payload: &BytesN<32>, rule_id: u32) -> [u8; 32] {
    AuthDigestPreimage {
        account: s.acc.address.clone(),
        signature_payload: payload.clone(),
        context_rule_ids: vec![&s.env, rule_id],
    }
    .digest(&s.env)
    .to_array()
}
/// Runs `__check_auth` with a real ed25519 session signature.
fn session_auth(s: &S, fx: &Fx, rule_id: u32, ctx: Context) -> bool {
    let payload = BytesN::<32>::random(&s.env);
    let sig = eph_sk(fx).sign(&digest(s, &payload, rule_id));
    let signer = Signer::External(s.refs.ed25519_verifier.clone(), eph_pub(&s.env, fx).into());
    let auth = AuthPayload {
        signers: map![&s.env, (signer, Bytes::from_array(&s.env, &sig.to_bytes()))],
        context_rule_ids: vec![&s.env, rule_id],
    };
    s.env
        .try_invoke_contract_check_auth::<SmartAccountError>(&s.acc.address, &payload, auth.into_val(&s.env), &vec![&s.env, ctx])
        .is_ok()
}
fn b64url(bytes: &[u8]) -> std::string::String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = std::string::String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..(c.len() + 1) {
            out.push(A[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}
/// Runs `__check_auth` with a real WebAuthn assertion from `key`.
fn passkey_auth(s: &S, key: &P256Key, rule_id: u32, ctx: Context) -> bool {
    let payload = BytesN::<32>::random(&s.env);
    let client_data = std::format!(
        r#"{{"type":"webauthn.get","challenge":"{}","origin":"http://localhost:3000"}}"#,
        b64url(&digest(s, &payload, rule_id))
    );
    let mut auth_data = std::vec![0u8; 32];
    auth_data.extend_from_slice(&[0x05, 0, 0, 0, 1]); // UP | UV, counter 1
    let cd_hash = s.env.crypto().sha256(&b(&s.env, client_data.as_bytes())).to_array();
    let mut msg = auth_data.clone();
    msg.extend_from_slice(&cd_hash);
    let sig: P256Sig = key.sign(&msg);
    let sig = sig.normalize_s().unwrap_or(sig);
    let sig_data = WebAuthnSigData {
        signature: BytesN::from_array(&s.env, &sig.to_bytes().into()),
        authenticator_data: b(&s.env, &auth_data),
        client_data: b(&s.env, client_data.as_bytes()),
    };
    let signer = Signer::External(s.refs.webauthn_verifier.clone(), p256_pub(&s.env, key));
    let auth = AuthPayload {
        signers: map![&s.env, (signer, sig_data.to_xdr(&s.env))],
        context_rule_ids: vec![&s.env, rule_id],
    };
    s.env
        .try_invoke_contract_check_auth::<SmartAccountError>(&s.acc.address, &payload, auth.into_val(&s.env), &vec![&s.env, ctx])
        .is_ok()
}
fn recovery_sig(s: &S, fx: &Fx, action: &str, new_passkey: &Bytes) -> BytesN<64> {
    let msg = s.acc.recovery_message(&Symbol::new(&s.env, action), new_passkey);
    let mut m = [0u8; 32];
    msg.copy_into_slice(&mut m);
    BytesN::from_array(&s.env, &eph_sk(fx).sign(&m).to_bytes())
}
fn new_passkey(s: &S) -> (P256Key, Bytes) {
    let k = P256Key::random(&mut p256::elliptic_curve::rand_core::OsRng);
    let pk = p256_pub(&s.env, &k);
    (k, pk)
}

// ---------------------------------------------------------------- passkey

#[test]
fn passkey_admin_signature_works_and_wrong_key_fails() {
    let s = setup(0);
    let ctx = self_ctx(&s, "add_guardian", vec![&s.env, Address::generate(&s.env).into_val(&s.env)]);
    assert!(passkey_auth(&s, &s.passkey_sk, 0, ctx.clone()));
    let (other, _) = new_passkey(&s);
    assert!(!passkey_auth(&s, &other, 0, ctx));
}

#[test]
fn owner_functions_require_auth() {
    let s = setup(0);
    s.env.set_auths(&[]);
    assert!(s.acc.try_link_identity(&b(&s.env, A1.proof), &b(&s.env, A1.pi)).is_err());
    assert!(s.acc.try_add_guardian(&Address::generate(&s.env)).is_err());
    assert!(s.acc.try_revoke_session(&eph_pub(&s.env, &A2)).is_err());
    assert!(s.acc.try_cancel_recovery(&CancelAuth::Owner).is_err());
}

// ---------------------------------------------------------------- linking + sessions

#[test]
fn link_then_session_happy_path() {
    let s = setup(0);
    let iss = link(&s, &A1);
    assert_eq!(iss, word(&s.env, A1.pi, 0));
    let idx = IndexDoubleClient::new(&s.env, &s.refs.identity_index);
    assert_eq!(idx.lookup(&iss, &word(&s.env, A1.pi, 3)), Some(s.acc.address.clone()));
    let rule = activate(&s, &A2);
    let st = s.acc.get_security_status();
    assert_eq!(st.identities.len(), 1);
    assert_eq!(st.sessions.get(eph_pub(&s.env, &A2)).unwrap().rule_id, rule);
    std::println!("activate_session budget: {:?}", s.env.cost_estimate().budget().cpu_instruction_cost());
}

#[test]
fn two_providers_can_be_linked_but_not_twice() {
    let s = setup(0);
    link(&s, &A1);
    link(&s, &B1);
    assert_eq!(s.acc.get_security_status().identities.len(), 2);
    assert_contract_err(s.acc.try_link_identity(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::IdentityAlreadyLinked);
}

#[test]
fn session_key_can_transfer_within_limit_only() {
    let s = setup(0);
    link(&s, &A1);
    let rule = activate(&s, &A2);
    let to = Address::generate(&s.env);
    assert!(session_auth(&s, &A2, rule, transfer_ctx(&s, &to, 60_0000000)));
    assert!(!session_auth(&s, &A2, rule, transfer_ctx(&s, &to, 50_0000000)), "would exceed 100 XLM / period");
    assert!(session_auth(&s, &A2, rule, transfer_ctx(&s, &to, 40_0000000)));
}

#[test]
fn session_key_cannot_touch_the_account_itself() {
    let s = setup(0);
    link(&s, &A1);
    let rule = activate(&s, &A2);
    let g = Address::generate(&s.env);
    assert!(!session_auth(&s, &A2, rule, self_ctx(&s, "add_guardian", vec![&s.env, g.into_val(&s.env)])));
    assert!(!session_auth(&s, &A2, rule, self_ctx(&s, "unlink_identity", vec![&s.env, word(&s.env, A1.pi, 0).into_val(&s.env)])));
    // nor authorize against the admin rule
    assert!(!session_auth(&s, &A2, 0, transfer_ctx(&s, &g, 1)));
}

#[test]
fn session_expires_on_unix_time() {
    let s = setup(0);
    link(&s, &A1);
    let rule = activate(&s, &A2);
    let to = Address::generate(&s.env);
    advance(&s, 3_599);
    assert!(session_auth(&s, &A2, rule, transfer_ctx(&s, &to, 1)));
    advance(&s, 1);
    assert!(!session_auth(&s, &A2, rule, transfer_ctx(&s, &to, 1)));
}

#[test]
fn revoked_session_is_rejected() {
    let s = setup(0);
    link(&s, &A1);
    let rule = activate(&s, &A2);
    s.acc.revoke_session(&eph_pub(&s.env, &A2));
    assert!(!session_auth(&s, &A2, rule, transfer_ctx(&s, &Address::generate(&s.env), 1)));
    assert!(s.acc.get_security_status().sessions.is_empty());
}

#[test]
fn unknown_signer_is_rejected() {
    let s = setup(0);
    link(&s, &A1);
    let rule = activate(&s, &A2);
    // A3's key was never activated
    assert!(!session_auth(&s, &A3, rule, transfer_ctx(&s, &Address::generate(&s.env), 1)));
}

// ---------------------------------------------------------------- proof check failures

#[test]
fn session_requires_linked_identity() {
    let s = setup(0);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::IdentityNotLinked);
    link(&s, &A1);
    s.acc.unlink_identity(&word(&s.env, A1.pi, 0));
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::IdentityNotLinked);
}

#[test]
fn wrong_address_seed_rejected() {
    let s = setup(0);
    link(&s, &A1);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, MALLORY.proof), &b(&s.env, MALLORY.pi)), Error::IdentityMismatch);
}

#[test]
fn wrong_aud_rejected() {
    let s = setup(0);
    link(&s, &A1);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A_OTHERAUD.proof), &b(&s.env, A_OTHERAUD.pi)), Error::IdentityMismatch);
}

#[test]
fn disallowed_aud_rejected() {
    let s = setup(0);
    link(&s, &A1);
    s.reg.set_allowed_auds(&word(&s.env, A1.pi, 0), &vec![&s.env]);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::AudNotAllowed);
}

#[test]
fn disabled_issuer_rejected() {
    let s = setup(0);
    link(&s, &A1);
    s.reg.set_issuer_enabled(&word(&s.env, A1.pi, 0), &false);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::AudNotAllowed);
}

#[test]
fn retired_key_rejected_after_grace() {
    let s = setup(0);
    link(&s, &A1);
    // retire issuer A's key; after the grace period proofs signed with it fail
    let iss = word(&s.env, A1.pi, 0);
    for w in &s.w {
        s.reg.report_missing(w, &iss, &String::from_str(&s.env, "dev-a-1"));
    }
    s.env.ledger().with_mut(|l| l.timestamp = T0); // still within grace
    activate(&s, &A2);
    advance(&s, 3_600);
    // A3 expires at T0+3600 too, so this also covers the key check before the expiry check
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A3.proof), &b(&s.env, A3.pi)), Error::KeyNotValid);
}

#[test]
fn pending_key_rejected() {
    let s = setup(0);
    // link B so that its proofs reach the registry check
    link(&s, &B1);
    // re-register issuer B's key under a fresh kid scheme: cancel it and submit again (pending again)
    let iss_b = word(&s.env, B1.pi, 0);
    s.reg.remove_key(&iss_b, &String::from_str(&s.env, "dev-b-1"));
    for w in &s.w {
        s.reg.submit_key(w, &iss_b, &String::from_str(&s.env, "dev-b-1"), &word(&s.env, B1.pi, 1));
    }
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, B2.proof), &b(&s.env, B2.pi)), Error::KeyNotValid);
    advance(&s, 60);
    activate(&s, &B2);
}

#[test]
fn expired_and_too_long_proofs_rejected() {
    let s = setup(0);
    link(&s, &A1);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A_LONG.proof), &b(&s.env, A_LONG.pi)), Error::ExpiryTooFar);
    advance(&s, 3_600);
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::ProofExpired);
}

#[test]
fn reused_ephemeral_key_rejected() {
    let s = setup(0);
    link(&s, &A1);
    activate(&s, &A2);
    assert!(s.acc.is_eph_used(&eph_pub(&s.env, &A2)));
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, A2.pi)), Error::EphemeralKeyUsed);
    // the link proof's key is burnt too
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A1.proof), &b(&s.env, A1.pi)), Error::EphemeralKeyUsed);
}

#[test]
fn tampered_proof_or_public_input_rejected() {
    let s = setup(0);
    link(&s, &A1);
    let mut proof = A2.proof.to_vec();
    proof[1234] ^= 1;
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, &proof), &b(&s.env, A2.pi)), Error::InvalidProof);
    // swap in another (unused) ephemeral key: every upstream check passes, the proof does not
    let mut pi = A2.pi.to_vec();
    pi[5 * 32 + 31] ^= 1;
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, &pi)), Error::InvalidProof);
    // proof of a different statement
    let mut pi = A2.pi.to_vec();
    pi[6 * 32 + 31] ^= 1; // expiry
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, &pi)), Error::InvalidProof);
    // malformed
    assert_contract_err(s.acc.try_activate_session(&b(&s.env, A2.proof), &b(&s.env, &A2.pi[..200])), Error::MalformedPublicInputs);
    // still usable afterwards: failed attempts do not burn the key
    activate(&s, &A2);
}

// ---------------------------------------------------------------- recovery

#[test]
fn recovery_delay_then_finalize() {
    let s = setup(0);
    link(&s, &A1);
    let sess_rule = activate(&s, &A2);
    let (new_key, pk) = new_passkey(&s);
    let p = s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    assert_eq!(p.executes_at, T0 + 120);
    assert_contract_err(s.acc.try_finalize_recovery(), Error::RecoveryNotReady);
    assert_contract_err(
        s.acc.try_start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk)),
        Error::RecoveryPending,
    );
    advance(&s, 120);
    s.acc.finalize_recovery();
    let st = s.acc.get_security_status();
    assert!(!st.recovery_pending);
    assert!(st.sessions.is_empty(), "sessions are cleared");
    assert_eq!(st.identities.len(), 1, "identities are kept");
    let new_rule = st.admin_rules.get(0).unwrap();
    let ctx = self_ctx(&s, "add_guardian", vec![&s.env, Address::generate(&s.env).into_val(&s.env)]);
    assert!(passkey_auth(&s, &new_key, new_rule, ctx.clone()));
    assert!(!passkey_auth(&s, &s.passkey_sk, 0, ctx), "old passkey rule is gone");
    assert!(!session_auth(&s, &A2, sess_rule, transfer_ctx(&s, &Address::generate(&s.env), 1)));
}

#[test]
fn recovery_signature_must_match_new_passkey() {
    let s = setup(0);
    link(&s, &A1);
    let (_, pk) = new_passkey(&s);
    let (_, attacker_pk) = new_passkey(&s);
    // a front-runner swapping in their own passkey cannot reuse the signature
    let sig = recovery_sig(&s, &A3, "recover", &pk);
    assert!(s.acc.try_start_recovery(&attacker_pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &sig).is_err());
    // a signature by a key other than the proof's ephemeral key fails too
    let sig = recovery_sig(&s, &A2, "recover", &pk);
    assert!(s.acc.try_start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &sig).is_err());
    assert!(s.acc.get_pending_recovery().is_none());
}

#[test]
fn owner_cancels_recovery() {
    let s = setup(0);
    link(&s, &A1);
    let (_, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    s.acc.cancel_recovery(&CancelAuth::Owner);
    advance(&s, 120);
    assert_contract_err(s.acc.try_finalize_recovery(), Error::NoPendingRecovery);
    // replaying the same recovery proof fails
    assert_contract_err(
        s.acc.try_start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk)),
        Error::EphemeralKeyUsed,
    );
}

#[test]
fn guardian_cancels_recovery_and_non_guardian_cannot() {
    let s = setup(0);
    link(&s, &A1);
    let g = Address::generate(&s.env);
    s.acc.add_guardian(&g);
    let (_, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    assert_contract_err(s.acc.try_cancel_recovery(&CancelAuth::Guardian(Address::generate(&s.env))), Error::NotGuardian);
    s.acc.cancel_recovery(&CancelAuth::Guardian(g));
    assert!(s.acc.get_pending_recovery().is_none());
}

#[test]
fn other_identity_cancels_but_same_identity_cannot() {
    let s = setup(0);
    link(&s, &A1);
    link(&s, &B1);
    let (_, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    assert_contract_err(s.acc.try_cancel_recovery(&CancelAuth::Identity(b(&s.env, A2.proof), b(&s.env, A2.pi))), Error::SameIdentity);
    s.acc.cancel_recovery(&CancelAuth::Identity(b(&s.env, B2.proof), b(&s.env, B2.pi)));
    assert!(s.acc.get_pending_recovery().is_none());
}

#[test]
fn fast_recovery_with_two_independent_identities() {
    let s = setup(2);
    link(&s, &A1);
    link(&s, &B1);
    let (new_key, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    // the same identity cannot approve twice
    assert_contract_err(
        s.acc.try_approve_recovery(&RecoveryApproval::Identity(b(&s.env, A2.proof), b(&s.env, A2.pi), recovery_sig(&s, &A2, "approve", &pk))),
        Error::AlreadyApproved,
    );
    // the approval must sign the pending passkey, not another one
    let (_, other_pk) = new_passkey(&s);
    assert!(s
        .acc
        .try_approve_recovery(&RecoveryApproval::Identity(b(&s.env, B2.proof), b(&s.env, B2.pi), recovery_sig(&s, &B2, "approve", &other_pk)))
        .is_err());
    let executed = s
        .acc
        .approve_recovery(&RecoveryApproval::Identity(b(&s.env, B2.proof), b(&s.env, B2.pi), recovery_sig(&s, &B2, "approve", &pk)));
    assert!(executed, "two independent identities execute immediately");
    let rule = s.acc.get_security_status().admin_rules.get(0).unwrap();
    assert!(passkey_auth(&s, &new_key, rule, self_ctx(&s, "add_guardian", vec![&s.env, Address::generate(&s.env).into_val(&s.env)])));
}

#[test]
fn fast_recovery_with_guardian() {
    let s = setup(2);
    link(&s, &A1);
    let g = Address::generate(&s.env);
    s.acc.add_guardian(&g);
    let (_, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    assert!(s.acc.approve_recovery(&RecoveryApproval::Guardian(g)));
    assert!(s.acc.get_pending_recovery().is_none());
}

#[test]
fn approvals_without_fast_policy_still_wait_for_delay() {
    let s = setup(0);
    link(&s, &A1);
    let g = Address::generate(&s.env);
    s.acc.add_guardian(&g);
    let (_, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    assert!(!s.acc.approve_recovery(&RecoveryApproval::Guardian(g)));
    assert_contract_err(s.acc.try_finalize_recovery(), Error::RecoveryNotReady);
}

#[test]
fn recovery_wipes_owner_added_rules() {
    let s = setup(0);
    link(&s, &A1);
    let extra_signer = Signer::Delegated(Address::generate(&s.env));
    let rule = s.acc.add_context_rule(
        &ContextRuleType::Default,
        &String::from_str(&s.env, "extra"),
        &None,
        &vec![&s.env, extra_signer],
        &Map::new(&s.env),
    );
    let (_, pk) = new_passkey(&s);
    s.acc.start_recovery(&pk, &b(&s.env, A3.proof), &b(&s.env, A3.pi), &recovery_sig(&s, &A3, "recover", &pk));
    advance(&s, 120);
    s.acc.finalize_recovery();
    assert!(s.acc.try_get_context_rule(&rule.id).is_err());
    assert_eq!(s.acc.get_context_rules_count(), 1);
}

#[test]
fn guardian_management() {
    let s = setup(0);
    let g = Address::generate(&s.env);
    s.acc.add_guardian(&g);
    assert_contract_err(s.acc.try_add_guardian(&g), Error::GuardianExists);
    s.acc.remove_guardian(&g);
    assert_contract_err(s.acc.try_remove_guardian(&g), Error::NotGuardian);
    for _ in 0..5 {
        s.acc.add_guardian(&Address::generate(&s.env));
    }
    assert_contract_err(s.acc.try_add_guardian(&Address::generate(&s.env)), Error::TooManyGuardians);
}

#[test]
#[should_panic]
fn constructor_rejects_bad_passkey() {
    let s = setup(0);
    let cfg = s.acc.get_security_status().config;
    s.env.register(SesameAccount, (b(&s.env, &[4u8; 10]), s.refs.clone(), cfg));
}

// ---------------------------------------------------------------- cross-language vectors

/// Fixed vectors that packages/sdk/test/vectors.test.ts must reproduce byte-for-byte.
#[test]
fn sdk_encoding_vectors() {
    use soroban_sdk::xdr::ToXdr;
    let env = Env::default();
    let account = Address::from_str(&env, "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE");
    let d = AuthDigestPreimage {
        account: account.clone(),
        signature_payload: BytesN::from_array(&env, &[7u8; 32]),
        context_rule_ids: vec![&env, 3u32, 4u32],
    }
    .digest(&env);
    let sig = WebAuthnSigData {
        signature: BytesN::from_array(&env, &[1u8; 64]),
        authenticator_data: Bytes::from_array(&env, &[2u8; 37]),
        client_data: Bytes::from_array(&env, b"{}"),
    }
    .to_xdr(&env);
    let verifier = Address::from_str(&env, "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
    let payload = AuthPayload {
        signers: map![&env, (Signer::External(verifier, Bytes::from_array(&env, &[9u8; 32])), Bytes::from_array(&env, &[5u8; 64]))],
        context_rule_ids: vec![&env, 3u32],
    }
    .to_xdr(&env);
    assert_eq!(hex(&d.to_array()), "2a7f020da109320c6fd373ea2bc7c14121a1fb5caea55d4ff516746143fbf5bf");
    assert_eq!(hex_b(&sig), "0000001100000001000000030000000f0000001261757468656e74696361746f725f6461746100000000000d00000025020202020202020202020202020202020202020202020202020202020202020202020202020000000000000f0000000b636c69656e745f64617461000000000d000000027b7d00000000000f000000097369676e61747572650000000000000d0000004001010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101010101");
    assert_eq!(hex_b(&payload), "0000001100000001000000020000000f00000010636f6e746578745f72756c655f69647300000010000000010000000100000003000000030000000f000000077369676e657273000000001100000001000000010000001000000001000000030000000f0000000845787465726e616c0000001200000001d7928b72c2703ccfeaf7eb9ff4ef4d504a55a8b979fc9b450ea2c842b4d1ce610000000d0000002009090909090909090909090909090909090909090909090909090909090909090000000d0000004005050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505050505");
}
fn hex(b: &[u8]) -> std::string::String {
    b.iter().map(|x| std::format!("{x:02x}")).collect()
}
fn hex_b(b: &Bytes) -> std::string::String {
    hex(&b.iter().collect::<std::vec::Vec<u8>>())
}
