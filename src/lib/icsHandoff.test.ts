import { beforeEach, describe, expect, it, vi } from "vitest";
import { HANDOFF_MS, handoffKey, readHandoffKey } from "./icsHandoff";

beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-secret-test-secret-test-secret"));

describe("handoff key", () => {
  const now = 1_800_000_000_000;
  let key = "";
  beforeEach(() => {
    key = handoffKey("member-1", "event-1", now);
  });

  it("names the member for that event until it expires", () => {
    expect(readHandoffKey(key, "event-1", now + 1000)).toBe("member-1");
    expect(readHandoffKey(key, "event-1", now + HANDOFF_MS)).toBeNull();
  });

  it("is no good for another event, member or expiry", () => {
    expect(readHandoffKey(key, "event-2", now)).toBeNull();
    const [, expires, signature] = key.split(".");
    expect(readHandoffKey(`member-2.${expires}.${signature}`, "event-1", now)).toBeNull();
    expect(readHandoffKey(`member-1.${Number(expires) + 1}.${signature}`, "event-1", now - 5000)).toBeNull();
    expect(readHandoffKey("nonsense", "event-1", now)).toBeNull();
    expect(readHandoffKey(`${key}.x`, "event-1", now)).toBeNull();
  });
});
