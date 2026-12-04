import { describe, expect, it } from "vitest";
import { planTake, type TakeActor, type TakeBooking, type TakeItem } from "@/lib/kitCustody";

const NOW = new Date("2026-12-05T12:00:00Z");
const ME = "me";
const leader: TakeActor = { id: ME, role: null, isWalkLeader: true, handlesKit: false };
const explorer: TakeActor = { id: ME, role: null, isWalkLeader: false, handlesKit: false };
const committee: TakeActor = { id: ME, role: "committee", isWalkLeader: false, handlesKit: true };

const radio: TakeItem = {
  status: "available",
  holder_member_id: null,
  equipment_id: "radios",
  equipment_name: "Radio",
  self_serve: true,
  restricted_to: null,
};
const tent: TakeItem = { ...radio, equipment_id: "tents", equipment_name: "Tent", self_serve: false };
const booking = (over: Partial<TakeBooking> = {}): TakeBooking => ({
  id: "r1",
  status: "booked",
  equipment_id: "tents",
  quantity: 1,
  itemsOut: 0,
  pickup_at: "2026-12-05T12:15:00Z",
  ...over,
});

describe("planTake: radios and first-aid kits", () => {
  it("lets a walk leader take one off the shelf or from whoever has it", () => {
    expect(planTake(radio, leader, [], NOW)).toEqual({ ok: true, action: "hand_out" });
    expect(planTake({ ...radio, status: "on_loan", holder_member_id: "other" }, leader, [], NOW)).toEqual({
      ok: true,
      action: "transfer",
    });
  });

  it("isn't for members who aren't walk leaders", () => {
    const plan = planTake(radio, explorer, [], NOW);
    expect(plan).toMatchObject({ ok: false, status: 403 });
  });

  it("says so when you already have it, or it's being repaired", () => {
    expect(planTake({ ...radio, status: "on_loan", holder_member_id: ME }, leader, [], NOW)).toMatchObject({ ok: false });
    expect(planTake({ ...radio, status: "maintenance" }, leader, [], NOW)).toMatchObject({ ok: false, status: 409 });
  });
});

describe("planTake: booked kit", () => {
  it("needs a booking", () => {
    const plan = planTake(tent, leader, [], NOW);
    expect(!plan.ok && plan.error).toMatch(/has to be booked/);
  });

  it("takes it against your booking from an hour before the pickup", () => {
    expect(planTake(tent, explorer, [booking()], NOW)).toEqual({ ok: true, action: "check_out", requestId: "r1" });
    const later = planTake(tent, explorer, [booking({ pickup_at: "2026-12-06T12:00:00Z" })], NOW);
    expect(!later.ok && later.error).toMatch(/Your pickup is/);
  });

  it("ignores bookings for other kit, and ones already fully taken", () => {
    expect(planTake(tent, explorer, [booking({ equipment_id: "stoves" })], NOW).ok).toBe(false);
    expect(planTake(tent, explorer, [booking({ itemsOut: 1 })], NOW).ok).toBe(false);
    expect(planTake(tent, explorer, [booking({ status: "approved", quantity: 2, itemsOut: 1 })], NOW)).toMatchObject({ ok: true });
  });

  it("is never passed between members", () => {
    const plan = planTake({ ...tent, status: "on_loan", holder_member_id: "other", holder_name: "Sam" }, leader, [booking()], NOW);
    expect(!plan.ok && plan.error).toMatch(/out with Sam/);
  });
});

describe("planTake: the committee", () => {
  it("can take anything to themselves, booked or not", () => {
    expect(planTake(tent, committee, [], NOW)).toEqual({ ok: true, action: "hand_out" });
    expect(planTake({ ...tent, status: "on_loan", holder_member_id: "other" }, committee, [], NOW)).toEqual({
      ok: true,
      action: "transfer",
    });
  });

  it("still can't take restricted kit their role isn't allowed", () => {
    const drone = { ...tent, restricted_to: ["principal", "admin"] as const };
    expect(planTake(drone, committee, [], NOW)).toMatchObject({ ok: false, status: 403 });
  });
});
