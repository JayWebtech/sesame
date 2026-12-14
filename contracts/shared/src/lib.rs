//! Types, constants and cross-contract interfaces shared by the Sesame contracts.
#![no_std]
use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env};

/// Size of an UltraHonk (bb 0.87.0, keccak, non-ZK) proof.
pub const PROOF_LEN: u32 = 14_592;
/// Number of public inputs exposed by `circuits/oidc_jwt`.
pub const NUM_PUBLIC_INPUTS: u32 = 7;
/// Public inputs are concatenated big-endian 32-byte field elements.
pub const PUBLIC_INPUTS_LEN: u32 = NUM_PUBLIC_INPUTS * 32;

/// Contracts this account depends on. Fixed at deployment by the factory.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refs {
    pub webauthn_verifier: Address,
    pub ed25519_verifier: Address,
    pub spending_limit_policy: Address,
    pub jwk_registry: Address,
    pub zk_verifier: Address,
    /// The factory, which keeps the (issuer, address_seed) -> account index.
    pub identity_index: Address,
    /// The only contract a session key may call (e.g. the native XLM SAC).
    pub session_token: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AccountConfig {
    /// Upper bound for `max_valid_until - now` of any proof.
    pub max_session_secs: u64,
    /// 72h on mainnet; the demo deployment uses ~2 minutes.
    pub recovery_delay_secs: u64,
    pub session_spend_limit: i128,
    pub session_period_ledgers: u32,
    /// Approvals (identities + guardians, including the one that started the
    /// recovery) that execute a recovery immediately. 0 disables the fast path.
    pub fast_recovery_approvals: u32,
}

/// The decoded public inputs of an `oidc_jwt` proof.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProofClaims {
    pub issuer_hash: BytesN<32>,
    pub jwk_fingerprint: BytesN<32>,
    pub aud_hash: BytesN<32>,
    pub address_seed: BytesN<32>,
    /// ed25519 public key reassembled from the two 16-byte public inputs.
    pub eph_pubkey: BytesN<32>,
    /// Unix seconds.
    pub max_valid_until: u64,
}

fn word(pi: &Bytes, i: u32) -> [u8; 32] {
    let mut out = [0u8; 32];
    pi.slice(i * 32..(i + 1) * 32).copy_into_slice(&mut out);
    out
}

/// Parses the 224-byte public-input blob. Returns `None` when it is malformed:
/// wrong length, a 16-byte key half that does not fit in 128 bits, or an expiry
/// that does not fit in a u64.
pub fn parse_public_inputs(env: &Env, pi: &Bytes) -> Option<ProofClaims> {
    if pi.len() != PUBLIC_INPUTS_LEN {
        return None;
    }
    let hi = word(pi, 4);
    let lo = word(pi, 5);
    let exp = word(pi, 6);
    if hi[..16].iter().any(|b| *b != 0) || lo[..16].iter().any(|b| *b != 0) {
        return None;
    }
    if exp[..24].iter().any(|b| *b != 0) {
        return None;
    }
    let mut eph = [0u8; 32];
    eph[..16].copy_from_slice(&hi[16..]);
    eph[16..].copy_from_slice(&lo[16..]);
    let mut exp_bytes = [0u8; 8];
    exp_bytes.copy_from_slice(&exp[24..]);
    Some(ProofClaims {
        issuer_hash: BytesN::from_array(env, &word(pi, 0)),
        jwk_fingerprint: BytesN::from_array(env, &word(pi, 1)),
        aud_hash: BytesN::from_array(env, &word(pi, 2)),
        address_seed: BytesN::from_array(env, &word(pi, 3)),
        eph_pubkey: BytesN::from_array(env, &eph),
        max_valid_until: u64::from_be_bytes(exp_bytes),
    })
}

#[contractclient(name = "JwkRegistryClient")]
pub trait JwkRegistryInterface {
    /// True when `fingerprint` is an active key of an enabled issuer, or a
    /// retired key still inside its grace period.
    fn is_valid(env: Env, issuer_hash: BytesN<32>, fingerprint: BytesN<32>) -> bool;
    /// True when the issuer is enabled and `aud_hash` is on its allow-list.
    fn is_allowed(env: Env, issuer_hash: BytesN<32>, aud_hash: BytesN<32>) -> bool;
}

#[contractclient(name = "ZkVerifierClient")]
pub trait ZkVerifierInterface {
    fn verify(env: Env, proof: Bytes, public_inputs: Bytes) -> bool;
}

#[contractclient(name = "IdentityIndexClient")]
pub trait IdentityIndexInterface {
    fn register_identity(env: Env, account: Address, issuer_hash: BytesN<32>, address_seed: BytesN<32>);
    fn unregister_identity(env: Env, account: Address, issuer_hash: BytesN<32>, address_seed: BytesN<32>);
}

/// Interface of an optional web-proof (zkTLS) verifier for JWKS updates.
/// v1 ships the interface only; see docs/threat-model.md.
#[contractclient(name = "WebProofVerifierClient")]
pub trait WebProofVerifierInterface {
    fn verify_key_proof(
        env: Env,
        issuer_hash: BytesN<32>,
        kid: soroban_sdk::String,
        fingerprint: BytesN<32>,
        proof: Bytes,
    ) -> bool;
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;

    #[test]
    fn parses_and_rejects() {
        let env = Env::default();
        let mut raw = [0u8; 224];
        raw[31] = 1; // issuer
        raw[4 * 32 + 16] = 0xaa; // eph hi first byte
        raw[5 * 32 + 31] = 0xbb; // eph lo last byte
        raw[6 * 32 + 31] = 42; // expiry
        let c = parse_public_inputs(&env, &Bytes::from_array(&env, &raw)).unwrap();
        assert_eq!(c.max_valid_until, 42);
        assert_eq!(c.eph_pubkey.to_array()[0], 0xaa);
        assert_eq!(c.eph_pubkey.to_array()[31], 0xbb);

        let mut bad = raw;
        bad[4 * 32] = 1; // hi does not fit in 128 bits
        assert!(parse_public_inputs(&env, &Bytes::from_array(&env, &bad)).is_none());
        let mut bad = raw;
        bad[6 * 32 + 23] = 1; // expiry > u64
        assert!(parse_public_inputs(&env, &Bytes::from_array(&env, &bad)).is_none());
        assert!(parse_public_inputs(&env, &Bytes::from_array(&env, &[0u8; 223])).is_none());
    }
}
