import { describe, expect, it } from "vitest";
import { deviceEvent, googleEventUrl } from "./calendarLinks";
import type { IcsEvent } from "./ics";

const walk: IcsEvent = {
  uid: "1@uclhiking",
  title: "Box Hill & back",
  startsAt: "2027-06-05T08:00:00Z",
  endsAt: "2027-06-05T16:00:00Z",
  allDay: false,
  location: "Waterloo, platform 1",
  description: "Meet 08:45\nhttps://example.test/portal/events/1",
  url: null,
  cancelled: false,
};

describe("deviceEvent", () => {
  it("passes times in milliseconds", () => {
    expect(deviceEvent(walk)).toEqual({
      title: "Box Hill & back",
      start: Date.parse("2027-06-05T08:00:00Z"),
      end: Date.parse("2027-06-05T16:00:00Z"),
      allDay: false,
      location: "Waterloo, platform 1",
      notes: walk.description,
    });
  });

  it("gives an eight hour default and marks a cancellation", () => {
    const event = deviceEvent({ ...walk, endsAt: null, cancelled: true });
    expect(event.end - event.start).toBe(8 * 3600_000);
    expect(event.title).toBe("Cancelled: Box Hill & back");
  });

  it("covers whole London days for all-day events", () => {
    // 23:00 UTC in summer is already the next day in London.
    const event = deviceEvent({ ...walk, allDay: true, startsAt: "2027-06-04T23:00:00Z", endsAt: "2027-06-06T12:00:00Z" });
    expect(event.start).toBe(Date.parse("2027-06-05T00:00:00Z"));
    expect(event.end).toBe(Date.parse("2027-06-07T00:00:00Z"));
  });
});

describe("googleEventUrl", () => {
  it("fills in the new-event page", () => {
    const url = new URL(googleEventUrl(walk));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe("Box Hill & back");
    expect(url.searchParams.get("dates")).toBe("20270605T080000Z/20270605T160000Z");
    expect(url.searchParams.get("location")).toBe("Waterloo, platform 1");
  });

  it("uses dates alone for an all-day event", () => {
    const url = new URL(googleEventUrl({ ...walk, allDay: true, endsAt: null }));
    expect(url.searchParams.get("dates")).toBe("20270605/20270606");
  });
});
