import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serviceAccount", () => ({
  exchangeVercelOidcForGcpToken: vi.fn(),
  signAssertion: vi.fn(),
  parseServiceAccountKey: (raw: string | undefined) => (raw ? { client_email: "sa@x", private_key: "k", token_uri: "t" } : null),
}));

const { sheetsWif } = await import("@/lib/googleSheets");

const WIF = { GCP_WIF_PROVIDER: "projects/1/locations/global/workloadIdentityPools/vercel/providers/vercel-team", GCP_WIF_SERVICE_ACCOUNT: "sa@x" };

describe("sheetsWif", () => {
  it("uses WIF on Vercel, even with a key present", () => {
    expect(sheetsWif({ ...WIF, VERCEL: "1", GCP_SA_KEY: "{}" })).toMatchObject({ email: "sa@x" });
  });
  it("uses the key off Vercel (local dev) when there is one", () => {
    expect(sheetsWif({ ...WIF, GCP_SA_KEY: "{}" })).toBeNull();
  });
  it("still tries WIF off Vercel when there's no key", () => {
    expect(sheetsWif({ ...WIF })).not.toBeNull();
  });
  it("is off when not configured", () => {
    expect(sheetsWif({ VERCEL: "1" })).toBeNull();
  });
});
