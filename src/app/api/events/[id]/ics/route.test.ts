import { beforeEach, describe, expect, it, vi } from "vitest";
import { handoffKey } from "@/lib/icsHandoff";

const state = vi.hoisted(() => ({
  member: null as Record<string, unknown> | null,
  row: null as Record<string, unknown> | null,
  visible: true,
}));

vi.mock("@/lib/session", () => ({ getCurrentMember: async () => state.member }));
vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.row }) }) }) }),
  }),
}));
vi.mock("@/lib/events", () => ({
  getEvent: async () => ({ id: "e1", suu_event_id: "s1", title: "Box Hill", starts_at: "2027-06-05T08:00:00Z", ends_at: null }),
}));
vi.mock("@/lib/eventPlans", () => ({ getEventPlan: async () => null }));
vi.mock("@/lib/walkVisibility", () => ({ canSeeEvent: async () => state.visible, viewerOf: () => ({}) }));

import { GET, POST } from "./route";

const params = { params: Promise.resolve({ id: "e1" }) };
const get = (query = "") => GET(new Request(`https://example.test/api/events/e1/ics${query}`), params);
const current = { id: "m1", membership_tier: "standard", revoked_at: null, membership_expires_at: null };

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-secret-test-secret-test-secret");
  state.member = null;
  state.row = current;
  state.visible = true;
});

describe("event .ics", () => {
  it("needs a session or a key", async () => {
    expect((await get()).status).toBe(401);
    expect((await get("?key=m1.1.x")).status).toBe(401);
    expect((await POST(new Request("https://example.test"), params)).status).toBe(401);
  });

  it("downloads for a signed-in member", async () => {
    state.member = current;
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");
  });

  it("hides an event the member may not see", async () => {
    state.member = current;
    state.visible = false;
    expect((await get()).status).toBe(404);
    expect((await get(`?key=${handoffKey("m1", "e1")}`)).status).toBe(404);
  });

  it("serves a handed-over link with no session, to a current member only", async () => {
    state.member = current;
    const { path } = (await (await POST(new Request("https://example.test"), params)).json()) as { path: string };
    state.member = null;
    const query = path.slice(path.indexOf("?"));
    const res = await get(query);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("inline");

    state.row = { ...current, revoked_at: "2027-01-01T00:00:00Z" };
    expect((await get(query)).status).toBe(401);
    state.row = { ...current, membership_expires_at: "2000-01-01T00:00:00Z" };
    expect((await get(query)).status).toBe(401);
  });
});
