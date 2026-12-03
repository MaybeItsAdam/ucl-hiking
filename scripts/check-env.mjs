#!/usr/bin/env node
/**
 * Check a Doppler config has every secret the app needs, in a shape that works,
 * before a deploy finds out the hard way. Values are read in memory and never
 * printed.
 *
 *   pnpm env:check         # production (local dev runs on it too)
 *   pnpm env:check dev     # the unused dev config
 *   pnpm env:check ci      # GitHub Actions
 */
import { execFileSync } from "node:child_process";

const config = process.argv[2] ?? "prd";

/** What each config must hold. */
const REQUIRED = {
  dev: ["SESSION_SECRET", "TOOLBOX_URL", "CRON_SECRET", "MEMBER_SYNC_SECRET"],
  prd: [
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    // Production builds apply migrations with it; without it the build fails. Not
    // POSTGRES_URL_NON_POOLING: Vercel's Supabase integration owns that name.
    "MIGRATE_DATABASE_URL",
    "NEXT_PUBLIC_APP_URL",
    "SESSION_SECRET",
    "SAFETY_DATA_KEY",
    "CRON_SECRET",
    "MEMBER_SYNC_SECRET",
    "TOOLBOX_URL",
    "TOOLBOX_API_TOKEN",
    "TOOLBOX_ORGANISER_ID",
    "TOOLBOX_WEBHOOK_SECRET",
  ],
  ci: [
    "ANDROID_KEYSTORE_BASE64",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
    // iOS: the shared match-certs repo and the App Store Connect API key.
    "MATCH_GIT_SSH_KEY",
    "MATCH_PASSWORD",
    "APP_STORE_CONNECT_API_KEY_ID",
    "APP_STORE_CONNECT_API_KEY_ISSUER_ID",
    "APP_STORE_CONNECT_API_KEY_CONTENT",
  ],
};

/** Shape checks for the ones that break quietly when pasted wrong. */
const SHAPE = {
  MIGRATE_DATABASE_URL: (v) => /^postgres(ql)?:\/\/[^:]+:[^@]+@/.test(v) || "must be a postgres:// URL with the password in it",
  NEXT_PUBLIC_APP_URL: (v) => /^https:\/\//.test(v) || "must be the https:// production URL",
  SESSION_SECRET: (v) => v.length >= 32 || "must be at least 32 characters",
  SAFETY_DATA_KEY: (v) => Buffer.from(v, "base64").length === 32 || "must be 32 bytes, base64 (openssl rand -base64 32)",
  FIREBASE_SERVICE_ACCOUNT: (v) => {
    const text = v.trim().startsWith("{") ? v : Buffer.from(v, "base64").toString("utf8");
    try {
      const json = JSON.parse(text);
      return (json.client_email && json.private_key) || "is JSON but has no client_email/private_key";
    } catch {
      return "must be the service-account JSON, raw or base64";
    }
  },
  PLAY_SERVICE_ACCOUNT_JSON: (v) => {
    try {
      return JSON.parse(v).type === "service_account" || "is not a service-account JSON";
    } catch {
      return "must be the raw service-account JSON";
    }
  },
  GOOGLE_SERVICES_JSON_BASE64: (v) => {
    try {
      return Boolean(JSON.parse(Buffer.from(v, "base64").toString("utf8")).project_info) || "is not a google-services.json";
    } catch {
      return "must be google-services.json, base64-encoded";
    }
  },
  // The whole .p8, armour included, base64-encoded. Only the inner body decodes
  // to bare DER and Fastlane fails with "Failed to generate JWT token".
  APP_STORE_CONNECT_API_KEY_CONTENT: (v) =>
    Buffer.from(v, "base64").toString("utf8").includes("-----BEGIN PRIVATE KEY-----") ||
    "must be the whole .p8 file, base64-encoded (base64 -i AuthKey_XXXX.p8)",
  APP_STORE_CONNECT_API_KEY_ISSUER_ID: (v) => /^[0-9a-f-]{36}$/i.test(v) || "must be the issuer UUID",
  MATCH_GIT_SSH_KEY: (v) => v.includes("PRIVATE KEY-----") || "must be the private deploy key, armour included",
  NEXT_PUBLIC_PUSH_ENABLED: (v, all) =>
    v !== "true" ||
    Boolean(all.FIREBASE_SERVICE_ACCOUNT) ||
    Boolean((all.FIREBASE_WIF_PROVIDER || all.GCP_WIF_PROVIDER) && (all.FIREBASE_WIF_SERVICE_ACCOUNT || all.GCP_WIF_SERVICE_ACCOUNT) && (all.FIREBASE_PROJECT_ID || all.GCP_PROJECT_ID)) ||
    "is true but neither FIREBASE_SERVICE_ACCOUNT nor FIREBASE_WIF_* is configured",
};

if (!REQUIRED[config]) {
  console.error(`Unknown config "${config}". Use one of: ${Object.keys(REQUIRED).join(", ")}.`);
  process.exit(2);
}

let secrets;
try {
  const out = execFileSync("scripts/doppler.sh", ["secrets", "download", "--no-file", "--format", "json", "-p", "hiking-webapp", "-c", config], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  secrets = JSON.parse(out);
} catch (e) {
  console.error(`Couldn't read Doppler config "${config}". Run \`doppler-hiking login\` (or \`doppler login\` to the UCL Hiking Club workplace) first.\n${e.stderr ?? e.message}`);
  process.exit(2);
}

const problems = [];
for (const name of REQUIRED[config]) {
  if (!secrets[name]?.trim()) problems.push(`${name} is missing`);
}
for (const [name, check] of Object.entries(SHAPE)) {
  const value = secrets[name];
  if (!value) continue;
  const result = check(value, secrets);
  if (result !== true) problems.push(`${name} ${result}`);
}

if (problems.length) {
  console.error(`✗ ${config}: ${problems.length} problem${problems.length === 1 ? "" : "s"}`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`✓ ${config}: ${REQUIRED[config].length} required secrets present, shapes check out`);
