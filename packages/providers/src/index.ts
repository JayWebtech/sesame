/**
 * OpenID Connect provider registry. Verified facts (issuer, endpoints, key type)
 * are recorded in docs/providers.md; adding a provider = one entry here + tests.
 */
export type ProviderId = "dev" | "google" | "facebook" | "apple" | "microsoft" | "twitch";

export type ProviderStatus = "supported" | "needs-developer-account" | "stretch";

export interface ProviderConfig {
  id: ProviderId;
  displayName: string;
  /** Accepted `iss` values. The first one is canonical and registered on-chain. */
  issuers: string[];
  discoveryUrl: string;
  jwksUrl: string;
  authorizationEndpoint: string;
  /** Implicit/hybrid response type that returns an ID token to the browser. */
  responseType: string;
  responseMode: "fragment" | "form_post";
  /** Only `openid`: fewer claims => shorter tokens => cheaper proofs. */
  scope: string;
  /** Environment variable holding this deployment's OAuth client id. */
  clientIdEnv: string;
  isTest: boolean;
  status: ProviderStatus;
  notes: string;
}

/** Issuer string of the local Dev Test Issuer (never enabled on mainnet). */
export const DEV_ISSUER = "https://dev-oidc.sesame.local";

export function devProvider(baseUrl = "http://localhost:4000"): ProviderConfig {
  const b = baseUrl.replace(/\/$/, "");
  return {
    id: "dev",
    displayName: "Dev Test Issuer",
    issuers: [DEV_ISSUER],
    discoveryUrl: `${b}/.well-known/openid-configuration`,
    jwksUrl: `${b}/jwks`,
    authorizationEndpoint: `${b}/authorize`,
    responseType: "id_token",
    responseMode: "fragment",
    scope: "openid",
    clientIdEnv: "SESAME_DEV_CLIENT_ID",
    isTest: true,
    status: "supported",
    notes: "Local mock OIDC provider (services/dev-oidc). TEST ONLY: its signing key is public.",
  };
}

export const PROVIDERS: Record<Exclude<ProviderId, "dev">, ProviderConfig> = {
  google: {
    id: "google",
    displayName: "Google",
    issuers: ["https://accounts.google.com", "accounts.google.com"],
    discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration",
    jwksUrl: "https://www.googleapis.com/oauth2/v3/certs",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    responseType: "id_token",
    responseMode: "fragment",
    scope: "openid",
    clientIdEnv: "SESAME_GOOGLE_CLIENT_ID",
    isTest: false,
    status: "supported",
    notes: "Docs allow both iss spellings; the https form is registered. Verify with a real token (docs/providers.md).",
  },
  facebook: {
    id: "facebook",
    displayName: "Facebook",
    issuers: ["https://www.facebook.com"],
    discoveryUrl: "https://www.facebook.com/.well-known/openid-configuration",
    jwksUrl: "https://www.facebook.com/.well-known/oauth/openid/jwks/",
    authorizationEndpoint: "https://facebook.com/dialog/oauth/", // from the discovery document (checked 2026-12-12)
    responseType: "id_token",
    responseMode: "fragment",
    scope: "openid",
    clientIdEnv: "SESAME_FACEBOOK_APP_ID",
    isTest: false,
    status: "supported",
    notes: "OIDC manual flow (response_type=id_token). Dev-mode test users are fine for the demo.",
  },
  apple: {
    id: "apple",
    displayName: "Apple",
    issuers: ["https://appleid.apple.com"],
    discoveryUrl: "https://appleid.apple.com/.well-known/openid-configuration",
    jwksUrl: "https://appleid.apple.com/auth/keys",
    authorizationEndpoint: "https://appleid.apple.com/auth/authorize",
    responseType: "code id_token",
    // fragment is allowed for id_token when no scope is requested (Apple's authorize docs), so no server endpoint
    responseMode: "fragment",
    scope: "",
    clientIdEnv: "SESAME_APPLE_SERVICES_ID",
    isTest: false,
    status: "needs-developer-account",
    notes: "Needs a paid Apple Developer membership (Services ID); sub is stable per team.",
  },
  microsoft: {
    id: "microsoft",
    displayName: "Microsoft (personal)",
    issuers: ["https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0"],
    discoveryUrl: "https://login.microsoftonline.com/consumers/v2.0/.well-known/openid-configuration",
    jwksUrl: "https://login.microsoftonline.com/consumers/discovery/v2.0/keys",
    authorizationEndpoint: "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize",
    responseType: "id_token",
    responseMode: "fragment",
    scope: "openid",
    clientIdEnv: "SESAME_MICROSOFT_CLIENT_ID",
    isTest: false,
    status: "stretch",
    notes: "Personal-accounts issuer only (tenant 9188040d-...). Organisational tenants are not accepted.",
  },
  twitch: {
    id: "twitch",
    displayName: "Twitch",
    issuers: ["https://id.twitch.tv/oauth2"],
    discoveryUrl: "https://id.twitch.tv/oauth2/.well-known/openid-configuration",
    jwksUrl: "https://id.twitch.tv/oauth2/keys",
    authorizationEndpoint: "https://id.twitch.tv/oauth2/authorize",
    responseType: "id_token",
    responseMode: "fragment",
    scope: "openid",
    clientIdEnv: "SESAME_TWITCH_CLIENT_ID",
    isTest: false,
    status: "stretch",
    notes: "OIDC compliant; low priority.",
  },
};

export function allProviders(devBaseUrl?: string): ProviderConfig[] {
  return [devProvider(devBaseUrl), ...Object.values(PROVIDERS)];
}

export function providerForIssuer(iss: string, devBaseUrl?: string): ProviderConfig | undefined {
  return allProviders(devBaseUrl).find((p) => p.issuers.includes(iss));
}

export interface AuthUrlParams {
  clientId: string;
  redirectUri: string;
  nonce: string;
  state: string;
}

/** Builds the provider's authorization URL for an ID-token sign-in bound to `nonce`. */
export function buildAuthUrl(p: ProviderConfig, a: AuthUrlParams): string {
  const u = new URL(p.authorizationEndpoint);
  u.searchParams.set("client_id", a.clientId);
  u.searchParams.set("redirect_uri", a.redirectUri);
  u.searchParams.set("response_type", p.responseType);
  if (p.scope) u.searchParams.set("scope", p.scope);
  u.searchParams.set("nonce", a.nonce);
  u.searchParams.set("state", a.state);
  // Apple's default response_mode (query) can't carry an id_token, so ask for it explicitly
  if (p.responseMode === "form_post" || p.id === "apple") u.searchParams.set("response_mode", p.responseMode);
  if (p.id === "google") u.searchParams.set("prompt", "select_account");
  return u.toString();
}

/** Extracts `id_token` and `state` from a redirect URL fragment (or query). */
export function parseAuthResponse(url: string): { idToken?: string; state?: string; error?: string } {
  const u = new URL(url);
  const params = new URLSearchParams(u.hash.startsWith("#") ? u.hash.slice(1) : u.search);
  return {
    idToken: params.get("id_token") ?? undefined,
    state: params.get("state") ?? undefined,
    error: params.get("error_description") ?? params.get("error") ?? undefined,
  };
}

export interface EnabledProvider {
  provider: ProviderConfig;
  /** OAuth client ids (token `aud` values) this deployment accepts. */
  clientIds: string[];
}

/** Default client id of the Dev Test Issuer (services/dev-oidc). */
export const DEV_CLIENT_ID = "sesame-wallet-dev";

/**
 * Providers this deployment serves: each provider whose client-id env var is set
 * (comma-separated for several), plus the Dev Test Issuer unless
 * `SESAME_ENABLE_DEV_ISSUER=0`.
 */
export function enabledProviders(env: Record<string, string | undefined>, devBaseUrl?: string): EnabledProvider[] {
  return allProviders(devBaseUrl).flatMap((p) => {
    if (p.isTest && env.SESAME_ENABLE_DEV_ISSUER === "0") return [];
    const raw = env[p.clientIdEnv] ?? (p.isTest ? DEV_CLIENT_ID : "");
    const clientIds = raw.split(",").map((s) => s.trim()).filter(Boolean);
    return clientIds.length ? [{ provider: p, clientIds }] : [];
  });
}
