import { HttpError, log, RateLimiter, Semaphore, serve } from "@sesame/service-kit";
import { validateInputs, type Prover } from "./prover.js";

export interface ProverServerOptions {
  prover: Prover;
  origins?: string[];
  concurrency?: number;
  maxQueue?: number;
  perIpPerMinute?: number;
}

export function createProverServer(o: ProverServerOptions) {
  const sem = new Semaphore(o.concurrency ?? 2);
  const maxQueue = o.maxQueue ?? 16;
  return serve({
    name: "prover-server",
    origins: o.origins,
    maxBody: 256 * 1024,
    limiter: new RateLimiter(o.perIpPerMinute ?? 10),
    routes: {
      "GET /health": () => ({ ok: true, prover: o.prover.kind, queued: sem.pending }),
      "POST /prove": async ({ body }) => {
        let inputs;
        try {
          inputs = validateInputs(((await body()) as { inputs?: unknown }).inputs);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
        if (sem.pending >= maxQueue) throw new HttpError(503, "prover busy, try again");
        const t0 = performance.now();
        const p = await sem.run(() => o.prover.prove(inputs)).catch((e: Error) => {
          // noir_js reports failed constraints; never echo the inputs
          throw new HttpError(422, `witness or proof failed: ${e.message.split("\n")[0]?.slice(0, 200)}`);
        });
        const ms = Math.round(performance.now() - t0);
        log("info", "proved", { ms, prover: o.prover.kind });
        return { proof: Buffer.from(p.proof).toString("base64"), publicInputs: Buffer.from(p.publicInputs).toString("base64"), ms };
      },
    },
  });
}
