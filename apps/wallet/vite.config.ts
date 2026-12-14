import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// SharedArrayBuffer (multithreaded proving) needs cross-origin isolation.
// OAuth uses full-page redirects, which COOP does not affect.
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

/** Serves the compiled circuit at /circuit/oidc_jwt.json (dev) and emits it into the build. */
function circuitAsset(): Plugin {
  const src = fileURLToPath(new URL("../../circuits/oidc_jwt/target/oidc_jwt.json", import.meta.url));
  return {
    name: "sesame-circuit",
    configureServer(server) {
      server.middlewares.use("/circuit/oidc_jwt.json", (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(readFileSync(src));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "circuit/oidc_jwt.json", source: readFileSync(src) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), circuitAsset()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  envDir: "../..",
  // client ids only; no secret env var may start with SESAME_ (see .env.example)
  envPrefix: ["VITE_", "SESAME_"],
  server: { host: process.env.BIND_HOST, port: Number(process.env.WALLET_PORT ?? 3000), strictPort: true, headers: isolation, fs: { allow: ["../.."] } },
  preview: { port: Number(process.env.WALLET_PORT ?? 3000), headers: isolation },
  optimizeDeps: {
    // wasm packages load their .wasm relative to themselves, so serve them as-is;
    // noir_js too: only the prover worker imports it, and a late discovery would
    // make Vite re-optimize and reload mid-sign-in on a fresh install
    exclude: ["@aztec/bb.js", "@noir-lang/noirc_abi", "@noir-lang/acvm_js", "@noir-lang/noir_js"],
    esbuildOptions: { target: "esnext" },
  },
  build: { target: "esnext" },
  worker: { format: "es" },
});
