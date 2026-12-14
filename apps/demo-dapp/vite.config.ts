import { defineConfig } from "vite";

export default defineConfig({
  base: process.env.DAPP_BASE ?? "/", // "/dapp/" when hosted (scripts/serve.sh)
  envDir: "../..",
  // client ids only; no secret env var may start with SESAME_ (see .env.example)
  envPrefix: ["VITE_", "SESAME_"],
  server: { host: process.env.BIND_HOST, port: Number(process.env.DAPP_PORT ?? 3001), strictPort: true },
  build: { target: "esnext" },
  optimizeDeps: { esbuildOptions: { target: "esnext" } },
});
