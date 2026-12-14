import { defineConfig } from "vite";

export default defineConfig({
  envDir: "../..",
  server: { host: process.env.BIND_HOST, port: Number(process.env.DAPP_PORT ?? 3001), strictPort: true },
  build: { target: "esnext" },
  optimizeDeps: { esbuildOptions: { target: "esnext" } },
});
