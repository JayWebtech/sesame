#!/usr/bin/env bash
# Hosted demo (Railway or any container host): everything behind one public port.
# Caddy serves the built wallet at /, the demo dApp at /dapp/ and proxies
# /api/{oidc,salt,prover,relayer}/ to the services on localhost.
# Needs SESAME_PUBLIC_URL (the URL people open) and a persistent volume for
# SESAME_SECRETS_FILE: a new salt secret would point every user at a new account.
set -euo pipefail
cd "$(dirname "$0")/.."
# Railway provides RAILWAY_PUBLIC_DOMAIN once the service has a domain
[ -n "${SESAME_PUBLIC_URL:-}" ] || [ -z "${RAILWAY_PUBLIC_DOMAIN:-}" ] || SESAME_PUBLIC_URL="https://$RAILWAY_PUBLIC_DOMAIN"
: "${SESAME_PUBLIC_URL:?set SESAME_PUBLIC_URL to the URL people open, e.g. https://sesame.example.com}"
export SESAME_PUBLIC_URL="${SESAME_PUBLIC_URL%/}" PORT="${PORT:-8080}" TRUST_PROXY="${TRUST_PROXY:-1}"
# keep the key-rotation demo's admin endpoints closed on a public site
export DEV_OIDC_ADMIN_TOKEN="${DEV_OIDC_ADMIN_TOKEN:-$(node -e 'console.log(require("crypto").randomBytes(16).toString("hex"))')}"

# the apps call the services through the public URL, so build them for it
api="$SESAME_PUBLIC_URL/api"
export VITE_RELAYER_URL="$api/relayer" VITE_SALT_URL="$api/salt" VITE_PROVER_URL="$api/prover" \
  VITE_DEV_OIDC_URL="$api/oidc" VITE_WATCHER_URL="$api/watcher" VITE_DAPP_URL="$SESAME_PUBLIC_URL/dapp/" \
  VITE_WALLET_URL="$SESAME_PUBLIC_URL"
pnpm --filter @sesame/wallet build
DAPP_BASE=/dapp/ pnpm --filter @sesame/demo-dapp build
[ -f "${SESAME_SECRETS_FILE:-.env.testnet.local}" ] || pnpm demo:seed

pnpm exec tsx scripts/demo-services.ts & svc=$!
for port in 4000 4100 4200 4400; do
  until curl -sf "http://localhost:$port/health" >/dev/null 2>&1 || curl -sf "http://localhost:$port/jwks" >/dev/null 2>&1; do
    kill -0 "$svc" 2>/dev/null || exit 1
    sleep 1
  done
done
caddy run --config scripts/Caddyfile --adapter caddyfile &
# if the services or Caddy exit, stop the container so the host restarts it
wait -n
exit 1
