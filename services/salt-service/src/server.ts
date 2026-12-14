/**
 * Salt service: verifies an OIDC ID token against its issuer's JWKS and returns
 * a deterministic per-(iss, aud, sub) salt. Tokens are never logged or stored.
 */
import { createHash } from "node:crypto";
import { decodeJwt, decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "jose";
import { HttpError, log, RateLimiter, serve, type Ctx } from "@sesame/service-kit";
import { deriveSalt } from "./salt.js";

export interface SaltIssuer {
  /** Accepted `iss` values. */
  issuers: string[];
  jwksUrl: string;
  /** Accepted `aud` values (OAuth client ids). */
  audiences: string[];
}

export interface SaltServiceOptions {
  masterSecret: Uint8Array;
  issuers: SaltIssuer[];
  origins?: string[];
  perIpPerMinute?: number;
  perSubjectPerMinute?: number;
  jwksTtlMs?: number;
}

/** Caches each JWKS; refetches on an unknown kid at most every 30 s. */
class JwksCache {
  private cache = new Map<string, { keys: JWK[]; at: number }>();
  constructor(readonly ttlMs: number) {}
  async key(url: string, kid: string): Promise<JWK | undefined> {
    const now = Date.now();
    let c = this.cache.get(url);
    const stale = !c || now - c.at > this.ttlMs;
    const unknownKid = c && !c.keys.some((k) => k.kid === kid) && now - c.at > 30_000;
    if (stale || unknownKid) {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new HttpError(502, `JWKS fetch failed (${res.status})`);
      c = { keys: ((await res.json()) as { keys: JWK[] }).keys ?? [], at: now };
      this.cache.set(url, c);
    }
    return c!.keys.find((k) => k.kid === kid);
  }
}

const MAX_JWT = 4096;

export function createSaltService(o: SaltServiceOptions) {
  if (o.masterSecret.length < 32) throw new Error("salt master secret must be at least 32 bytes");
  const jwks = new JwksCache(o.jwksTtlMs ?? 10 * 60_000);
  const perSubject = new RateLimiter(o.perSubjectPerMinute ?? 10);

  async function salt({ body }: Ctx) {
    const { jwt } = (await body()) as { jwt?: unknown };
    if (typeof jwt !== "string" || jwt.length > MAX_JWT) throw new HttpError(400, "jwt must be a string of at most 4096 chars");
    let iss: string | undefined, kid: string | undefined;
    try {
      iss = decodeJwt(jwt).iss;
      kid = decodeProtectedHeader(jwt).kid;
    } catch {
      throw new HttpError(400, "malformed jwt");
    }
    const cfg = o.issuers.find((i) => iss !== undefined && i.issuers.includes(iss));
    if (!cfg || !iss) throw new HttpError(400, "unsupported issuer");
    if (!kid) throw new HttpError(400, "jwt has no kid");
    const jwk = await jwks.key(cfg.jwksUrl, kid);
    if (!jwk || jwk.kty !== "RSA" || !jwk.n) throw new HttpError(401, "unknown signing key");
    let payload;
    try {
      ({ payload } = await jwtVerify(jwt, await importJWK({ ...jwk, alg: "RS256" }, "RS256"), {
        issuer: iss, audience: cfg.audiences, algorithms: ["RS256"], clockTolerance: 60,
      }));
    } catch (e) {
      throw new HttpError(401, `token rejected: ${(e as { code?: string }).code ?? "invalid"}`);
    }
    if (typeof payload.sub !== "string" || !payload.sub) throw new HttpError(400, "token has no sub");
    if (typeof payload.aud !== "string") throw new HttpError(400, "token aud must be a single string");
    const subjectKey = createHash("sha256").update(`${iss}\0${payload.sub}`).digest("hex");
    if (!perSubject.take(subjectKey)) throw new HttpError(429, "rate limited");
    const s = deriveSalt(o.masterSecret, iss, payload.aud, payload.sub);
    log("info", "salt issued", { issuer: iss });
    return { salt: "0x" + s.toString(16).padStart(62, "0"), kid, n: jwk.n };
  }

  return serve({
    name: "salt-service",
    origins: o.origins,
    limiter: new RateLimiter(o.perIpPerMinute ?? 30),
    maxBody: 8 * 1024,
    routes: {
      "GET /health": () => ({ ok: true, issuers: o.issuers.map((i) => i.issuers[0]) }),
      "POST /salt": salt,
    },
  });
}
