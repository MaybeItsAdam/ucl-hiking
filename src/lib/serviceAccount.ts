import { createSign } from "node:crypto";

/**
 * The site's Google service account, whose JSON key is in `GCP_SA_KEY`.
 * No SDK: a signed JWT is exchanged for an access token (see googleSheets.ts).
 */

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  project_id: string;
  token_uri: string;
}

/** The key from raw JSON or base64 JSON, or null if it isn't a usable service account key. */
export function parseServiceAccountKey(raw: string | undefined): ServiceAccountKey | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const json = trimmed.startsWith("{") ? trimmed : Buffer.from(trimmed, "base64").toString("utf8");
  try {
    const key = JSON.parse(json) as Partial<ServiceAccountKey> & { type?: string };
    if (key.type !== "service_account" || !key.client_email || !key.private_key || !key.project_id) return null;
    return {
      client_email: key.client_email,
      private_key: key.private_key,
      project_id: key.project_id,
      token_uri: key.token_uri || "https://oauth2.googleapis.com/token",
    };
  } catch {
    return null;
  }
}

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** An RS256 JWT assertion for Google's OAuth token endpoint. */
export function signAssertion(
  key: ServiceAccountKey,
  nowSeconds = Math.floor(Date.now() / 1000),
  scope = "https://www.googleapis.com/auth/cloud-platform",
): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: key.client_email,
      scope,
      aud: key.token_uri,
      iat: nowSeconds,
      exp: nowSeconds + 600,
    }),
  );
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(key.private_key);
  return `${header}.${claims}.${b64url(signature)}`;
}

const VERCEL_REQUEST_CONTEXT_SYMBOL = Symbol.for("@vercel/request-context");

export async function readVercelOidcToken(): Promise<string> {
  const ctx = (
    globalThis as Record<
      symbol,
      { get?: () => { headers?: Record<string, string | undefined> } } | undefined
    >
  )[VERCEL_REQUEST_CONTEXT_SYMBOL];
  const fromContext = ctx?.get?.()?.headers?.["x-vercel-oidc-token"]?.trim();
  if (fromContext) return fromContext;

  const fromEnv = process.env.VERCEL_OIDC_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  try {
    const { headers } = await import("next/headers");
    const fromHeaders = (await headers()).get("x-vercel-oidc-token")?.trim();
    if (fromHeaders) return fromHeaders;
  } catch {
    // Outside a Next.js request scope (scripts, unit tests).
  }

  throw new Error("Vercel OIDC token unavailable");
}

/**
 * Exchange a Vercel OIDC token for a short-lived GCP access token via
 * Workload Identity Federation (STS -> IAM Credentials generateAccessToken).
 */
export async function exchangeVercelOidcForGcpToken(opts: {
  wifProvider: string;
  serviceAccountEmail: string;
  scope: string;
  timeoutMs?: number;
}): Promise<{ accessToken: string; expiresAt: number }> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const subjectToken = await readVercelOidcToken();
  const audience = opts.wifProvider.startsWith("//iam.googleapis.com/")
    ? opts.wifProvider
    : `//iam.googleapis.com/${opts.wifProvider.replace(/^\/+/, "")}`;

  const stsRes = await fetch("https://sts.googleapis.com/v1/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
      subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
      subjectToken,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!stsRes.ok) throw new Error(`GCP STS token exchange returned HTTP ${stsRes.status}`);
  const stsBody = (await stsRes.json().catch(() => ({}))) as { access_token?: string };
  if (!stsBody.access_token) throw new Error("GCP STS token exchange returned no access_token");

  const impRes = await fetch(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(opts.serviceAccountEmail)}:generateAccessToken`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${stsBody.access_token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ scope: [opts.scope] }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  if (!impRes.ok) throw new Error(`GCP IAM generateAccessToken returned HTTP ${impRes.status}`);
  const impBody = (await impRes.json().catch(() => ({}))) as {
    accessToken?: string;
    expireTime?: string;
  };
  if (!impBody.accessToken) throw new Error("GCP IAM generateAccessToken returned no accessToken");
  const parsedExp = impBody.expireTime ? Date.parse(impBody.expireTime) : NaN;
  return {
    accessToken: impBody.accessToken,
    expiresAt: Number.isFinite(parsedExp) ? parsedExp : Date.now() + 3600_000,
  };
}
