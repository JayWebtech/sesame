/**
 * Dev Test Issuer — a minimal OpenID Connect provider for local development,
 * CI and judges. TEST ONLY: its default signing key is committed to the repo,
 * so anyone can mint tokens for this issuer. It is registered on testnet with
 * `is_test = true` and must never be enabled on mainnet.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair, importJWK, type JWK } from "jose";
import { DEV_ISSUER } from "@sesame-wallet/providers";

export interface DevKey {
  kid: string;
  privateJwk: JWK;
  publishedAt: number;
  /** The key tokens are signed with. Default: the newest key. */
  signing?: boolean;
}

export interface DevOidcOptions {
  publicUrl: string;
  keys: DevKey[];
  clients: string[];
  redirectPrefixes: string[];
  adminToken: string;
  allowDirectIssue: boolean;
  onKeysChanged?: (keys: DevKey[]) => void;
}

const TEST_USERS = [
  { sub: "test-user-alice", label: "Alice (test)" },
  { sub: "test-user-bob", label: "Bob (test)" },
  { sub: "test-user-carol", label: "Carol (test)" },
];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function newDevKey(): Promise<DevKey> {
  const { privateKey } = await generateKeyPair("RS256", { modulusLength: 2048, extractable: true });
  const kid = `dev-${Date.now().toString(36)}`;
  return { kid, privateJwk: { ...(await exportJWK(privateKey)), kid, alg: "RS256", use: "sig" }, publishedAt: Date.now() };
}

function publicJwk(k: DevKey): JWK {
  const { kty, n, e } = k.privateJwk;
  return { kty, n, e, kid: k.kid, alg: "RS256", use: "sig" };
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 64 * 1024) throw new Error("body too large");
  }
  return body;
}

function send(res: ServerResponse, status: number, body: unknown, type = "application/json") {
  res.writeHead(status, {
    "content-type": type,
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, x-admin-token",
    "cache-control": "no-store",
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

export function createDevOidc(opts: DevOidcOptions): { server: Server; issue: (p: IssueParams) => Promise<string> } {
  const keys = opts.keys;
  if (keys.length === 0) throw new Error("dev-oidc needs at least one key");

  // Like real providers, a rotated-in key is published first and used for signing
  // only after `/admin/sign-with` (i.e. once watchers have activated it on-chain).
  const signingKey = () => keys.find((k) => k.signing) ?? keys[keys.length - 1]!;
  const issue = async (p: IssueParams) => {
    const k = signingKey();
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ nonce: p.nonce, azp: p.aud })
      .setProtectedHeader({ alg: "RS256", kid: k.kid, typ: "JWT" })
      .setIssuer(DEV_ISSUER)
      .setAudience(p.aud)
      .setSubject(p.sub)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .setJti(randomUUID())
      .sign(await importJWK(k.privateJwk, "RS256"));
  };

  const redirectAllowed = (u: string) => opts.redirectPrefixes.some((p) => u.startsWith(p));

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", opts.publicUrl);
      if (req.method === "OPTIONS") return send(res, 204, "");
      if (url.pathname === "/health") return send(res, 200, { ok: true, keys: keys.length });
      if (url.pathname === "/.well-known/openid-configuration") {
        return send(res, 200, {
          issuer: DEV_ISSUER,
          authorization_endpoint: `${opts.publicUrl}/authorize`,
          jwks_uri: `${opts.publicUrl}/jwks`,
          response_types_supported: ["id_token"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          scopes_supported: ["openid"],
          claims_supported: ["iss", "aud", "sub", "nonce", "iat", "exp", "azp", "jti"],
          "x-sesame-test-only": true,
        });
      }
      if (url.pathname === "/jwks") return send(res, 200, { keys: keys.map(publicJwk) });

      if (url.pathname === "/authorize" && req.method === "GET") {
        const q = url.searchParams;
        const clientId = q.get("client_id") ?? "", redirect = q.get("redirect_uri") ?? "", nonce = q.get("nonce") ?? "";
        if (!opts.clients.includes(clientId)) return send(res, 400, "unknown client_id", "text/plain");
        if (!redirectAllowed(redirect)) return send(res, 400, "redirect_uri not allowed", "text/plain");
        if (q.get("response_type") !== "id_token" || !nonce) return send(res, 400, "response_type=id_token and nonce are required", "text/plain");
        const hidden = ["client_id", "redirect_uri", "nonce", "state"].map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? "")}">`).join("");
        const users = TEST_USERS.map((u) => `<button name="sub" value="${u.sub}">${esc(u.label)}<small>${u.sub}</small></button>`).join("");
        return send(res, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dev Test Issuer</title>
<style>body{font:16px system-ui;margin:0;background:#fff7e6;color:#1c1917}.banner{background:#b45309;color:#fff;padding:12px 16px;font-weight:700}main{max-width:420px;margin:32px auto;padding:0 16px}
button{display:block;width:100%;text-align:left;margin:8px 0;padding:14px;border:1px solid #d6d3d1;border-radius:10px;background:#fff;font:inherit;cursor:pointer}button:focus-visible,button:hover{border-color:#b45309;outline:2px solid #b45309}
small{display:block;color:#57534e;font-size:13px}label{display:block;margin-top:20px;font-size:14px}input[type=text]{width:100%;box-sizing:border-box;padding:12px;border:1px solid #d6d3d1;border-radius:10px;font:inherit}</style></head>
<body><div class="banner" role="alert">TEST PROVIDER — not secure. Its signing key is public. Never use for real funds.</div>
<main><h1>Sign in to Dev Test Issuer</h1><p>Requested by <code>${esc(clientId)}</code>. Pick a test user:</p>
<form method="post" action="authorize">${hidden}${users}<label for="custom">Or any test subject id</label><input id="custom" type="text" name="custom_sub" maxlength="64" pattern="[A-Za-z0-9._-]+" autocomplete="off"><button name="sub" value="__custom">Continue with custom subject</button></form></main></body></html>`, "text/html; charset=utf-8");
      }

      if (url.pathname === "/authorize" && req.method === "POST") {
        const f = new URLSearchParams(await readBody(req));
        const clientId = f.get("client_id") ?? "", redirect = f.get("redirect_uri") ?? "", nonce = f.get("nonce") ?? "";
        let sub = f.get("sub") ?? "";
        if (sub === "__custom") sub = (f.get("custom_sub") ?? "").trim();
        if (!opts.clients.includes(clientId) || !redirectAllowed(redirect) || !nonce) return send(res, 400, "invalid request", "text/plain");
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(sub)) return send(res, 400, "invalid subject", "text/plain");
        const idToken = await issue({ sub, aud: clientId, nonce });
        const frag = new URLSearchParams({ id_token: idToken, state: f.get("state") ?? "" });
        res.writeHead(302, { location: `${redirect}#${frag}` });
        return res.end();
      }

      // Non-interactive issuance for scripts/CI (TEST ONLY).
      if (url.pathname === "/dev/issue" && req.method === "POST") {
        if (!opts.allowDirectIssue) return send(res, 403, { error: "direct issuance disabled" });
        const b = JSON.parse(await readBody(req)) as Partial<IssueParams>;
        if (!b.sub || !b.aud || !b.nonce || !opts.clients.includes(b.aud)) return send(res, 400, { error: "sub, aud (known client) and nonce required" });
        return send(res, 200, { id_token: await issue({ sub: b.sub, aud: b.aud, nonce: b.nonce }) });
      }

      if (url.pathname.startsWith("/admin/")) {
        if (req.headers["x-admin-token"] !== opts.adminToken) return send(res, 401, { error: "bad admin token" });
        const listing = () => ({ keys: keys.map((k) => ({ kid: k.kid, publishedAt: k.publishedAt })), signingKid: signingKey().kid });
        if (url.pathname === "/admin/keys") return send(res, 200, listing());
        if (url.pathname === "/admin/rotate" && req.method === "POST") {
          const current = signingKey();
          keys.forEach((k) => (k.signing = k === current));
          keys.push(await newDevKey());
          opts.onKeysChanged?.(keys);
          return send(res, 200, listing());
        }
        if (url.pathname === "/admin/sign-with" && req.method === "POST") {
          const { kid } = JSON.parse(await readBody(req)) as { kid?: string };
          const k = keys.find((x) => x.kid === kid);
          if (!k) return send(res, 404, { error: "unknown kid" });
          keys.forEach((x) => (x.signing = x === k));
          opts.onKeysChanged?.(keys);
          return send(res, 200, listing());
        }
        if (url.pathname === "/admin/drop-oldest" && req.method === "POST") {
          if (keys.length < 2) return send(res, 409, { error: "cannot drop the only key" });
          if (keys[0] === signingKey()) return send(res, 409, { error: "cannot drop the signing key" });
          keys.shift();
          opts.onKeysChanged?.(keys);
          return send(res, 200, { kids: keys.map((k) => k.kid) });
        }
      }
      send(res, 404, { error: "not found" });
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : "error" });
    }
  });
  return { server, issue };
}

export interface IssueParams {
  sub: string;
  aud: string;
  nonce: string;
}
