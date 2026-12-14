/** Shared HTTP plumbing for Sesame services: JSON routes, CORS, rate limits, safe logs. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

/** Field names that must never reach a log line. */
const SECRET_FIELD = /jwt|token|salt|secret|seed|private|password|inputs|proof|authorization/i;

export function log(level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown> = {}): void {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) safe[k] = SECRET_FIELD.test(k) ? "[redacted]" : v;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...safe }, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  (level === "error" ? console.error : console.log)(line);
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code?: number) {
    super(message);
  }
}

/** Token bucket per key: `burst` requests, refilled at `perMinute`. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(readonly perMinute: number, readonly burst = perMinute) {}
  take(key: string, now = Date.now()): boolean {
    const b = this.buckets.get(key) ?? { tokens: this.burst, at: now };
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 60_000) * this.perMinute);
    b.at = now;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(key, b);
    if (this.buckets.size > 50_000) this.buckets.clear(); // shortcut: crude memory cap; use Redis for multi-instance
    return ok;
  }
}

export function clientIp(req: IncomingMessage, trustProxy = process.env.TRUST_PROXY === "1"): string {
  const fwd = trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim() : "";
  return fwd || req.socket.remoteAddress || "unknown";
}

export async function readJson(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, "request body too large");
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  ip: string;
  body: () => Promise<unknown>;
}
export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;

export interface ServeOptions {
  /** "METHOD /path" -> handler. Handlers return a JSON body or throw HttpError. */
  routes: Record<string, Handler>;
  /** Allowed CORS origins; "*" allows any. */
  origins?: string[];
  maxBody?: number;
  limiter?: RateLimiter;
  name: string;
}

export function serve(o: ServeOptions): Server {
  const origins = o.origins ?? ["*"];
  return createServer(async (req, res) => {
    const origin = String(req.headers.origin ?? "");
    if (origins.includes("*")) res.setHeader("access-control-allow-origin", "*");
    else if (origins.includes(origin)) (res.setHeader("access-control-allow-origin", origin), res.setHeader("vary", "origin"));
    res.setHeader("access-control-allow-headers", "content-type");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    const path = (req.url ?? "/").split("?")[0];
    const handler = o.routes[`${req.method} ${path}`];
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    };
    if (!handler) return send(404, { error: "not found" });
    const ip = clientIp(req);
    if (o.limiter && req.method === "POST" && !o.limiter.take(ip)) return send(429, { error: "rate limited" });
    try {
      send(200, await handler({ req, res, ip, body: () => readJson(req, o.maxBody) }));
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message, code: e.code });
      log("error", `${o.name}: unhandled`, { path, err: e instanceof Error ? e.message : String(e) });
      send(500, { error: "internal error" });
    }
  });
}

export function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`missing env ${name}`);
  return v;
}

/** Serializes async jobs (e.g. one sequence number per relayer account). */
export class Queue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(job: () => Promise<T>): Promise<T> {
    const p = this.tail.then(job, job);
    this.tail = p.catch(() => undefined);
    return p;
  }
}

/** Runs at most `n` jobs at once. */
export class Semaphore {
  private active = 0;
  private waiting: Array<() => void> = [];
  constructor(readonly n: number) {}
  get pending() {
    return this.waiting.length;
  }
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.n) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await job();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}
