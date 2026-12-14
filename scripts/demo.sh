#!/usr/bin/env bash
# One command for the local demo against the deployed testnet contracts:
#   wallet :3000, demo dApp :3001, dev OIDC :4000, salt :4100, prover :4200,
#   relayer :4400 and (with operator watcher keys) watchers :4300.
set -euo pipefail
cd "$(dirname "$0")/.."

node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Sesame needs Node 22 or newer"; exit 1; }
command -v pnpm >/dev/null || { echo "install pnpm 10 (corepack enable)"; exit 1; }

[ -d node_modules ] || pnpm install --frozen-lockfile
pnpm build
[ -f "${SESAME_SECRETS_FILE:-.env.testnet.local}" ] || pnpm demo:seed

pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

pnpm exec tsx scripts/demo-services.ts & pids+=($!)
for port in 4000 4100 4200 4400; do
  until curl -sf "http://localhost:$port/health" >/dev/null 2>&1 || curl -sf "http://localhost:$port/jwks" >/dev/null 2>&1; do sleep 1; done
done
pnpm --filter @sesame/wallet dev & pids+=($!)
pnpm --filter @sesame/demo-dapp dev & pids+=($!)

cat <<MSG

  Sesame demo is running against Stellar testnet.
    Wallet      http://localhost:3000
    Demo dApp   http://localhost:3001  (link the Test provider in the wallet first)
  Press Ctrl+C to stop.

MSG
wait
