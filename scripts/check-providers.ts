/**
 * Fetches each real provider's OIDC discovery document and JWKS and checks them
 * against packages/providers: issuer, jwks_uri, authorization endpoint, RS256
 * support, RSA-2048 keys with e=AQAB, and id_token response types. Output feeds
 * docs/providers.md. Real-token checks (nonce echo, length, sub) need client ids.
 */
import { allProviders } from "@sesame-wallet/providers";

const bits = (n: string) => Buffer.from(n, "base64url").length * 8;
const rows = [];
for (const p of allProviders().filter((x) => !x.isTest)) {
  try {
    const d = await (await fetch(p.discoveryUrl)).json();
    const jwks = await (await fetch(d.jwks_uri)).json();
    const keys = (jwks.keys as Array<Record<string, string>>).map((k) => `${k.kty}/${k.alg ?? "-"}/${k.n ? bits(k.n) : "?"}b/e=${k.e}`);
    rows.push({
      provider: p.id,
      issuer: d.issuer, issuerMatches: p.issuers.includes(d.issuer) || p.issuers.includes(String(d.issuer).replace("{tenantid}", "9188040d-6c67-4c5b-b112-36a304b66dad")),
      jwksMatches: d.jwks_uri === p.jwksUrl, authMatches: d.authorization_endpoint === p.authorizationEndpoint,
      algs: d.id_token_signing_alg_values_supported, responseTypes: d.response_types_supported,
      claims: d.claims_supported?.length ?? "-", keys,
    });
  } catch (e) {
    rows.push({ provider: p.id, error: (e as Error).message });
  }
}
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), rows }, null, 1));
