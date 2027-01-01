import type { DeviceEvent } from "@/lib/device";
import type { IcsEvent } from "@/lib/ics";

/** One club event, as the phone's calendar and Google Calendar want it. */

const londonDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
const DAY = 24 * 60 * 60 * 1000;
/** The same length the .ics gives a walk with no end time (lib/ics). */
const DEFAULT_LENGTH = 8 * 60 * 60 * 1000;

function range(event: IcsEvent): { start: number; end: number } {
  if (event.allDay) {
    const midnight = (iso: string) => Date.parse(`${londonDate.format(new Date(iso))}T00:00:00Z`);
    return { start: midnight(event.startsAt), end: midnight(event.endsAt ?? event.startsAt) + DAY };
  }
  const start = Date.parse(event.startsAt);
  const end = event.endsAt ? Date.parse(event.endsAt) : 0;
  return { start, end: end > start ? end : start + DEFAULT_LENGTH };
}

const title = (event: IcsEvent) => (event.cancelled ? `Cancelled: ${event.title}` : event.title);

export function deviceEvent(event: IcsEvent): DeviceEvent {
  return {
    title: title(event),
    ...range(event),
    allDay: event.allDay,
    location: event.location ?? "",
    notes: event.description ?? "",
  };
}

/** Google Calendar's "new event" page, filled in. */
export function googleEventUrl(event: IcsEvent): string {
  const { start, end } = range(event);
  const stamp = (ms: number) => {
    const iso = new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
    return event.allDay ? iso.slice(0, 8) : iso;
  };
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: title(event),
    dates: `${stamp(start)}/${stamp(end)}`,
    details: event.description ?? "",
    location: event.location ?? "",
    ctz: "Europe/London",
  })}`;
}
