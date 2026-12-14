# Local demo image: wallet, demo dApp, dev OIDC, salt, prover and relayer against
# the deployed Stellar testnet contracts. Proving runs in the browser; the server
# fallback uses bb.js (WASM) here because no native bb binary is shipped.
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* \
  && corepack enable && corepack prepare pnpm@10.34.5 --activate
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV BIND_HOST=0.0.0.0 SESAME_SECRETS_FILE=/data/secrets.env
VOLUME /data
EXPOSE 3000 3001 4000 4100 4200 4400
CMD ["bash", "scripts/demo.sh"]
