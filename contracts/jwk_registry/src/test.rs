extern crate std;
use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    vec, Address, Bytes, BytesN, Env, String,
};

struct T<'a> {
    env: Env,
    reg: JwkRegistryClient<'a>,
    admin: Address,
    w: [Address; 3],
}

const DELAY: u64 = 3600;
const GRACE: u64 = 86_400;

fn h(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}
fn kid(env: &Env, s: &str) -> String {
    String::from_str(env, s)
}

fn setup<'a>() -> T<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let admin = Address::generate(&env);
    let w = [Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    let id = env.register(
        JwkRegistry,
        (admin.clone(), vec![&env, w[0].clone(), w[1].clone(), w[2].clone()], 2u32, DELAY, GRACE),
    );
    let reg = JwkRegistryClient::new(&env, &id);
    reg.add_issuer(&h(&env, 1), &String::from_str(&env, "Issuer A"), &false, &vec![&env, h(&env, 0xa1)]);
    reg.add_issuer(&h(&env, 2), &String::from_str(&env, "Issuer B"), &true, &vec![&env, h(&env, 0xb1)]);
    T { env, reg, admin, w }
}

fn advance(env: &Env, secs: u64) {
    let t = env.ledger().timestamp();
    env.ledger().set_timestamp(t + secs);
}

#[test]
fn quorum_then_delay_then_active() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    assert_eq!(t.reg.submit_key(&t.w[0], &a, &k, &fp), None);
    assert!(!t.reg.is_valid(&a, &fp));
    // same watcher twice does not count twice
    assert_eq!(t.reg.submit_key(&t.w[0], &a, &k, &fp), None);
    assert_eq!(t.reg.submit_key(&t.w[1], &a, &k, &fp), Some(KeyStatus::Pending));
    assert!(!t.reg.is_valid(&a, &fp), "pending keys are not valid");
    advance(&t.env, DELAY - 1);
    assert!(!t.reg.is_valid(&a, &fp));
    advance(&t.env, 1);
    assert!(t.reg.is_valid(&a, &fp));
    assert_eq!(t.reg.get_key(&a, &k).unwrap().status, KeyStatus::Active);
}

#[test]
fn per_issuer_isolation() {
    let t = setup();
    let (a, b, k, fp) = (h(&t.env, 1), h(&t.env, 2), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    advance(&t.env, DELAY);
    assert!(t.reg.is_valid(&a, &fp));
    assert!(!t.reg.is_valid(&b, &fp), "key of issuer A must not validate for B");
    assert!(!t.reg.is_valid(&h(&t.env, 9), &fp), "unknown issuer");
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn non_watcher_rejected() {
    let t = setup();
    let outsider = Address::generate(&t.env);
    t.reg.submit_key(&outsider, &h(&t.env, 1), &kid(&t.env, "k1"), &h(&t.env, 0xf1));
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn unknown_issuer_rejected() {
    let t = setup();
    t.reg.submit_key(&t.w[0], &h(&t.env, 7), &kid(&t.env, "k1"), &h(&t.env, 0xf1));
}

#[test]
fn split_votes_do_not_reach_quorum() {
    let t = setup();
    let (a, k) = (h(&t.env, 1), kid(&t.env, "k1"));
    t.reg.submit_key(&t.w[0], &a, &k, &h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[1], &a, &k, &h(&t.env, 0xf2));
    advance(&t.env, DELAY * 10);
    assert!(t.reg.get_key(&a, &k).is_none());
    assert!(!t.reg.is_valid(&a, &h(&t.env, 0xf1)));
    assert!(!t.reg.is_valid(&a, &h(&t.env, 0xf2)));
}

#[test]
fn conflicting_fingerprint_never_activates() {
    let t = setup();
    let (a, k, fp, evil) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1), h(&t.env, 0xee));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    // a full quorum for a different fingerprint on the same kid only raises a conflict
    t.reg.submit_key(&t.w[0], &a, &k, &evil);
    t.reg.submit_key(&t.w[1], &a, &k, &evil);
    t.reg.submit_key(&t.w[2], &a, &k, &evil);
    advance(&t.env, DELAY);
    assert!(t.reg.is_valid(&a, &fp));
    assert!(!t.reg.is_valid(&a, &evil));
    assert_eq!(t.reg.get_key(&a, &k).unwrap().fingerprint, fp);
}

#[test]
fn admin_cancels_pending_key() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    t.reg.cancel_pending(&a, &k);
    advance(&t.env, DELAY);
    assert!(!t.reg.is_valid(&a, &fp));
    assert!(t.reg.get_key(&a, &k).is_none());
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn cannot_cancel_active_key() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    advance(&t.env, DELAY);
    t.reg.cancel_pending(&a, &k);
}

#[test]
fn retire_with_grace_period() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    advance(&t.env, DELAY);
    assert_eq!(t.reg.report_missing(&t.w[0], &a, &k), Some(KeyStatus::Active));
    assert_eq!(t.reg.report_missing(&t.w[2], &a, &k), Some(KeyStatus::Retired));
    assert!(t.reg.is_valid(&a, &fp), "retired key valid during grace");
    advance(&t.env, GRACE - 1);
    assert!(t.reg.is_valid(&a, &fp));
    advance(&t.env, 1);
    assert!(!t.reg.is_valid(&a, &fp));
}

#[test]
fn reappearing_key_clears_missing_votes() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    advance(&t.env, DELAY);
    t.reg.report_missing(&t.w[0], &a, &k);
    t.reg.submit_key(&t.w[0], &a, &k, &fp); // flaky fetch: key is back
    assert_eq!(t.reg.report_missing(&t.w[1], &a, &k), Some(KeyStatus::Active));
}

#[test]
fn missing_pending_key_is_dropped() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    t.reg.report_missing(&t.w[0], &a, &k);
    assert_eq!(t.reg.report_missing(&t.w[1], &a, &k), None);
    advance(&t.env, DELAY);
    assert!(!t.reg.is_valid(&a, &fp));
}

#[test]
fn disabled_issuer_invalidates_keys_and_auds() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    advance(&t.env, DELAY);
    assert!(t.reg.is_allowed(&a, &h(&t.env, 0xa1)));
    t.reg.set_issuer_enabled(&a, &false);
    assert!(!t.reg.is_valid(&a, &fp));
    assert!(!t.reg.is_allowed(&a, &h(&t.env, 0xa1)));
    t.reg.set_issuer_enabled(&a, &true);
    assert!(t.reg.is_valid(&a, &fp));
}

#[test]
fn aud_allow_list_is_per_issuer() {
    let t = setup();
    let (a, b) = (h(&t.env, 1), h(&t.env, 2));
    assert!(t.reg.is_allowed(&a, &h(&t.env, 0xa1)));
    assert!(!t.reg.is_allowed(&a, &h(&t.env, 0xb1)));
    assert!(!t.reg.is_allowed(&b, &h(&t.env, 0xa1)));
    t.reg.set_allowed_auds(&a, &vec![&t.env, h(&t.env, 0xa2)]);
    assert!(!t.reg.is_allowed(&a, &h(&t.env, 0xa1)));
    assert!(t.reg.is_allowed(&a, &h(&t.env, 0xa2)));
}

#[test]
fn test_issuer_flag_is_recorded() {
    let t = setup();
    assert!(!t.reg.get_issuer(&h(&t.env, 1)).unwrap().is_test);
    assert!(t.reg.get_issuer(&h(&t.env, 2)).unwrap().is_test);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn duplicate_issuer_rejected() {
    let t = setup();
    t.reg.add_issuer(&h(&t.env, 1), &String::from_str(&t.env, "dup"), &false, &vec![&t.env]);
}

#[test]
fn admin_functions_require_admin_auth() {
    let t = setup();
    t.env.set_auths(&[]);
    let r = t.reg.try_add_issuer(&h(&t.env, 5), &String::from_str(&t.env, "x"), &false, &vec![&t.env]);
    assert!(r.is_err());
    assert!(t.reg.try_set_issuer_enabled(&h(&t.env, 1), &false).is_err());
    assert!(t.reg.try_set_watchers(&vec![&t.env, t.admin.clone()], &1).is_err());
    assert!(t.reg.try_cancel_pending(&h(&t.env, 1), &kid(&t.env, "k1")).is_err());
}

#[test]
fn watcher_submission_requires_watcher_auth() {
    let t = setup();
    t.env.set_auths(&[]);
    assert!(t.reg.try_submit_key(&t.w[0], &h(&t.env, 1), &kid(&t.env, "k1"), &h(&t.env, 0xf1)).is_err());
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn invalid_threshold_rejected() {
    let t = setup();
    t.reg.set_watchers(&vec![&t.env, t.w[0].clone()], &2);
}

#[test]
fn watcher_set_can_change() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.set_watchers(&vec![&t.env, t.w[0].clone()], &1);
    assert_eq!(t.reg.submit_key(&t.w[0], &a, &k, &fp), Some(KeyStatus::Pending));
    assert!(t.reg.try_submit_key(&t.w[1], &a, &kid(&t.env, "k2"), &fp).is_err());
}

// ---- web-proof slot (the real zkTLS verifier is a roadmap item; this is a test double)

#[contract]
struct WebProofDouble;
#[contractimpl]
impl WebProofDouble {
    pub fn verify_key_proof(_e: Env, _i: BytesN<32>, _k: String, _f: BytesN<32>, proof: Bytes) -> bool {
        proof.len() == 1 && proof.get(0) == Some(1)
    }
}

#[test]
fn web_proof_counts_as_one_vote() {
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    assert!(t.reg.try_submit_key_with_proof(&a, &k, &fp, &Bytes::from_array(&t.env, &[1])).is_err(), "not configured");
    let v = t.env.register(WebProofDouble, ());
    t.reg.set_web_proof_verifier(&Some(v));
    assert!(t.reg.try_submit_key_with_proof(&a, &k, &fp, &Bytes::from_array(&t.env, &[0])).is_err(), "bad proof");
    assert_eq!(t.reg.submit_key_with_proof(&a, &k, &fp, &Bytes::from_array(&t.env, &[1])), None);
    assert_eq!(t.reg.submit_key_with_proof(&a, &k, &fp, &Bytes::from_array(&t.env, &[1])), None, "one vote only");
    assert_eq!(t.reg.submit_key(&t.w[0], &a, &k, &fp), Some(KeyStatus::Pending));
}

#[test]
fn ttl_is_extended_on_access() {
    use soroban_sdk::testutils::storage::Persistent;
    let t = setup();
    let (a, k, fp) = (h(&t.env, 1), kid(&t.env, "k1"), h(&t.env, 0xf1));
    t.reg.submit_key(&t.w[0], &a, &k, &fp);
    t.reg.submit_key(&t.w[1], &a, &k, &fp);
    let ttl = t.env.as_contract(&t.reg.address, || t.env.storage().persistent().get_ttl(&DataKey::Key(a.clone(), k.clone())));
    assert!(ttl >= TTL_EXTEND - 1, "ttl {ttl}");
}

#[test]
fn kid_list_tracks_records_and_prunes_expired() {
    let t = setup();
    let a = h(&t.env, 1);
    for (i, k) in ["k1", "k2"].iter().enumerate() {
        t.reg.submit_key(&t.w[0], &a, &kid(&t.env, k), &h(&t.env, 0xf0 + i as u8));
        t.reg.submit_key(&t.w[1], &a, &kid(&t.env, k), &h(&t.env, 0xf0 + i as u8));
    }
    assert_eq!(t.reg.get_kids(&a), vec![&t.env, kid(&t.env, "k1"), kid(&t.env, "k2")]);
    advance(&t.env, DELAY);
    t.reg.report_missing(&t.w[0], &a, &kid(&t.env, "k1"));
    t.reg.report_missing(&t.w[1], &a, &kid(&t.env, "k1"));
    assert_eq!(t.reg.get_kids(&a).len(), 2, "retired keys stay listed during grace");
    advance(&t.env, GRACE);
    t.reg.submit_key(&t.w[0], &a, &kid(&t.env, "k3"), &h(&t.env, 0xf3));
    t.reg.submit_key(&t.w[1], &a, &kid(&t.env, "k3"), &h(&t.env, 0xf3));
    assert_eq!(t.reg.get_kids(&a), vec![&t.env, kid(&t.env, "k2"), kid(&t.env, "k3")]);
    assert!(t.reg.get_key(&a, &kid(&t.env, "k1")).is_none());
}
