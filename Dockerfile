# Sesame demo image against the deployed Stellar testnet contracts.
# - `docker compose up`: local demo (wallet :3000, dApp :3001, services :4000-4400)
# - with SESAME_PUBLIC_URL (or on Railway): hosted demo behind one port (scripts/serve.sh)
# Proving runs in the browser; the server fallback uses bb.js (WASM) here because
# no native bb binary is shipped.
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* \
  && corepack enable && corepack prepare pnpm@10.34.5 --activate
# hosted mode reverse proxy (scripts/Caddyfile); a static Go binary, runs on Debian
COPY --from=caddy:2.11.9 /usr/bin/caddy /usr/local/bin/caddy
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV BIND_HOST=0.0.0.0 SESAME_SECRETS_FILE=/data/secrets.env
# /data must be a persistent volume (compose: sesame-data; Railway: a volume at /data)
EXPOSE 3000 3001 4000 4100 4200 4400 8080
CMD ["bash", "scripts/docker-start.sh"]
