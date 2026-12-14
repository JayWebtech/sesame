extern crate std;
use super::*;
use soroban_sdk::Env;

const VK: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/vk");
const PROOF: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/alice_a_1.proof");
const PI: &[u8] = include_bytes!("../../../circuits/oidc_jwt/fixtures/alice_a_1.pi");

fn setup(env: &Env) -> ZkVerifierClient<'_> {
    let id = env.register(ZkVerifier, (Bytes::from_slice(env, VK),));
    ZkVerifierClient::new(env, &id)
}

#[test]
fn verifies_real_proof() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let v = setup(&env);
    env.cost_estimate().budget().reset_default();
    assert!(v.verify(&Bytes::from_slice(&env, PROOF), &Bytes::from_slice(&env, PI)));
    std::println!("verify cpu_insns={} mem_bytes={}", env.cost_estimate().budget().cpu_instruction_cost(), env.cost_estimate().budget().memory_bytes_cost());
}

#[test]
fn rejects_tampered_public_input() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let v = setup(&env);
    for i in [0usize, 32, 64, 96, 128, 160, 223] {
        let mut pi = PI.to_vec();
        pi[i] ^= 1;
        assert!(!v.verify(&Bytes::from_slice(&env, PROOF), &Bytes::from_slice(&env, &pi)), "byte {i}");
    }
}

#[test]
fn rejects_tampered_proof_and_bad_lengths() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let v = setup(&env);
    let mut proof = PROOF.to_vec();
    proof[2000] ^= 1;
    assert!(!v.verify(&Bytes::from_slice(&env, &proof), &Bytes::from_slice(&env, PI)));
    assert!(!v.verify(&Bytes::from_slice(&env, &PROOF[1..]), &Bytes::from_slice(&env, PI)));
    assert!(!v.verify(&Bytes::from_slice(&env, PROOF), &Bytes::from_slice(&env, &PI[..200])));
}

#[test]
#[should_panic]
fn rejects_invalid_vk() {
    let env = Env::default();
    env.register(ZkVerifier, (Bytes::from_slice(&env, &VK[..100]),));
}
