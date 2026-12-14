//! On-chain verifier for `circuits/oidc_jwt` proofs (UltraHonk, keccak transcript,
//! non-ZK flavor; bb 0.87.0) using Soroban's native BN254 host functions via
//! NethermindEth's `ultrahonk_soroban_verifier`.
//!
//! The verification key is immutable after deployment. Anyone can deploy an
//! instance with any VK, so integrators must check `vk_bytes()` / `vk_hash()`
//! against the VK built from the circuit in this repository.
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Bytes, BytesN, Env};
use ultrahonk_soroban_verifier::{UltraHonkVerifier, PROOF_BYTES};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidVk = 1,
    VkNotSet = 2,
}

#[contracttype]
enum Key {
    Vk,
}

#[contract]
pub struct ZkVerifier;

#[contractimpl]
impl ZkVerifier {
    pub fn __constructor(env: Env, vk: Bytes) -> Result<(), Error> {
        UltraHonkVerifier::new(&env, &vk).map_err(|_| Error::InvalidVk)?;
        env.storage().instance().set(&Key::Vk, &vk);
        Ok(())
    }

    pub fn vk_bytes(env: Env) -> Result<Bytes, Error> {
        env.storage().instance().get(&Key::Vk).ok_or(Error::VkNotSet)
    }

    /// SHA-256 of the stored VK, for quick audits against `circuits/oidc_jwt/fixtures/vk`.
    pub fn vk_hash(env: Env) -> Result<BytesN<32>, Error> {
        Ok(env.crypto().sha256(&Self::vk_bytes(env.clone())?).to_bytes())
    }

    /// Bumps the instance + code TTL. Kept out of `verify` on purpose: rent for the
    /// 22 KB code entry is the dominant fee (measured 36 XLM for 60 days on testnet).
    pub fn extend_ttl(env: Env, extend_to_ledgers: u32) {
        env.storage().instance().extend_ttl(extend_to_ledgers, extend_to_ledgers);
    }

    /// Returns `true` only for a valid proof of the stored circuit with exactly
    /// these public inputs (concatenated 32-byte big-endian field elements).
    pub fn verify(env: Env, proof: Bytes, public_inputs: Bytes) -> bool {
        if proof.len() as usize != PROOF_BYTES || public_inputs.len() % 32 != 0 {
            return false;
        }
        let Some(vk) = env.storage().instance().get::<_, Bytes>(&Key::Vk) else {
            return false;
        };
        match UltraHonkVerifier::new(&env, &vk) {
            Ok(v) => v.verify(&proof, &public_inputs).is_ok(),
            Err(_) => false,
        }
    }
}

#[cfg(test)]
mod test;
