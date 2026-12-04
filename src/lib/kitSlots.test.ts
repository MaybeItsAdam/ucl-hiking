import { describe, expect, it } from "vitest";
import { isSlotStart, openAvailability, parseAvailability, slotDays, SLOTS_PER_DAY } from "@/lib/kitSlots";

// Friday 4 December 2026, 10:00 in London (GMT).
const NOW = new Date("2026-12-04T10:00:00Z");

describe("slotDays", () => {
  it("offers two weeks from today, 9am to 9pm in 15-minute slots", () => {
    const days = slotDays(NOW);
    expect(days).toHaveLength(14);
    expect(days[0].date).toBe("2026-12-04");
    expect(days[0].slots).toHaveLength(SLOTS_PER_DAY);
    expect(days[0].slots[0]).toBe("2026-12-04T09:00:00.000Z");
    expect(days[0].slots[SLOTS_PER_DAY - 1]).toBe("2026-12-04T20:45:00.000Z");
  });

  it("keeps London's wall clock across the clocks changing", () => {
    const days = slotDays(new Date("2027-03-27T10:00:00Z"));
    // 28 March 2027 is BST: 9am London is 08:00 UTC.
    expect(days[1].date).toBe("2027-03-28");
    expect(days[1].slots[0]).toBe("2027-03-28T08:00:00.000Z");
  });
});

describe("parseAvailability", () => {
  it("needs at least one time", () => {
    expect(parseAvailability([], NOW).ok).toBe(false);
    expect(parseAvailability(undefined, NOW).ok).toBe(false);
  });

  it("keeps real slots to come, sorted and once each", () => {
    const parsed = parseAvailability(
      ["2026-12-05T10:15:00.000Z", "2026-12-04T11:00:00Z", "2026-12-05T10:15:00.000Z", "2026-12-04T09:30:00Z"],
      NOW,
    );
    expect(parsed).toEqual({ ok: true, slots: ["2026-12-04T11:00:00.000Z", "2026-12-05T10:15:00.000Z"] });
  });

  it("refuses times off the grid or past the two weeks", () => {
    expect(parseAvailability(["2026-12-05T10:10:00Z"], NOW).ok).toBe(false);
    expect(parseAvailability(["2026-12-05T21:00:00Z"], NOW).ok).toBe(false);
    expect(parseAvailability(["2026-12-05T08:45:00Z"], NOW).ok).toBe(false);
    expect(parseAvailability(["2026-12-25T10:00:00Z"], NOW).ok).toBe(false);
    expect(parseAvailability(["nonsense"], NOW).ok).toBe(false);
  });

  it("says so when every time has passed", () => {
    const parsed = parseAvailability(["2026-12-04T09:00:00Z"], NOW);
    expect(!parsed.ok && parsed.error).toMatch(/passed/);
  });
});

describe("openAvailability and isSlotStart", () => {
  it("drops past slots and junk from a stored list", () => {
    expect(openAvailability(["2026-12-04T09:00:00.000Z", "2026-12-04T12:00:00.000Z", 5, "x"], NOW)).toEqual([
      "2026-12-04T12:00:00.000Z",
    ]);
    expect(openAvailability(null, NOW)).toEqual([]);
  });

  it("knows a slot start", () => {
    expect(isSlotStart("2026-12-04T20:45:00.000Z")).toBe(true);
    expect(isSlotStart("2026-12-04T20:46:00.000Z")).toBe(false);
  });
});
