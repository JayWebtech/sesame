#!/usr/bin/env bash
# Recompiles the OIDC circuit, runs its Noir tests and regenerates the proof
# fixtures and verification key. Needs nargo 1.0.0-beta.9 and bb 0.87.0.
# A new circuit means a new VK: redeploy zk_verifier (pnpm deploy:testnet).
set -euo pipefail
cd "$(dirname "$0")/../circuits/oidc_jwt"
export PATH="$HOME/.nargo/bin:$HOME/.bb/bin:$PATH"

[[ "$(nargo --version | head -1)" == *"1.0.0-beta.9"* ]] || { echo "need nargo 1.0.0-beta.9 (noirup -v 1.0.0-beta.9)"; exit 1; }
[[ "$(bb --version)" == *"0.87.0"* ]] || { echo "need bb 0.87.0 (bbup -v 0.87.0)"; exit 1; }

nargo compile
nargo test
nargo info --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const f=JSON.parse(s).programs[0].functions[0];console.log("ACIR opcodes:",f.opcodes)})'
bb gates --scheme ultra_honk -b target/oidc_jwt.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log("circuit size:",JSON.parse(s).functions[0].circuit_size))'
pnpm fixtures
echo "circuit built: target/oidc_jwt.json, fixtures/ and fixtures/vk updated"
