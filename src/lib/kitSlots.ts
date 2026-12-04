import { parsePickupTime } from "@/lib/kitCustody";

/**
 * The availability grid for a kit booking: the borrower marks every 15-minute
 * slot they could meet in, over the next two weeks, 9am to 9pm London time;
 * a committee member picks one of them for the handover.
 *
 * A slot is named by its start as a UTC ISO string ("2026-12-05T09:15:00.000Z"),
 * so it means the same instant everywhere and survives the clocks changing.
 */

export const SLOT_MINUTES = 15;
export const DAY_START_HOUR = 9;
export const DAY_END_HOUR = 21;
export const BOOKING_DAYS = 14;
/** Slots per day: 9:00 to 20:45 starts. */
export const SLOTS_PER_DAY = ((DAY_END_HOUR - DAY_START_HOUR) * 60) / SLOT_MINUTES;

export interface SlotDay {
  /** London calendar day, YYYY-MM-DD. */
  date: string;
  /** "Fri 5". */
  label: string;
  /** Every slot of the day, in order, as ISO starts. */
  slots: string[];
}

const londonDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
const dayLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric" });
const timeLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const slotLabelFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The ISO start of a London wall-clock time on a London day. */
function slotAt(date: string, minutesFromMidnight: number): string {
  const h = String(Math.floor(minutesFromMidnight / 60)).padStart(2, "0");
  const m = String(minutesFromMidnight % 60).padStart(2, "0");
  return parsePickupTime(`${date}T${h}:${m}`)!;
}

/**
 * The days on offer, from today (London) for BOOKING_DAYS days. Every slot of
 * each day is listed, past ones included, so the columns line up; use
 * `isOpenSlot` to grey out the ones that have gone.
 */
export function slotDays(now: Date = new Date()): SlotDay[] {
  const today = londonDay.format(now);
  const days: SlotDay[] = [];
  for (let d = 0; d < BOOKING_DAYS; d++) {
    const date = addDays(today, d);
    const slots: string[] = [];
    for (let i = 0; i < SLOTS_PER_DAY; i++) slots.push(slotAt(date, DAY_START_HOUR * 60 + i * SLOT_MINUTES));
    days.push({ date, label: dayLabel.format(new Date(slots[0])), slots });
  }
  return days;
}

/** "09:15": a slot's London start time. */
export function slotTime(iso: string): string {
  return timeLabel.format(new Date(iso));
}

/** "Fri 5 Dec, 09:15". */
export function slotLabel(iso: string): string {
  return slotLabelFormat.format(new Date(iso));
}

/** Whether a slot is still to come. */
export function isOpenSlot(iso: string, now: Date = new Date()): boolean {
  return Date.parse(iso) > now.getTime();
}

/** Whether `iso` is the start of a real slot: on the quarter hour, 9:00 to 20:45 London. */
export function isSlotStart(iso: string): boolean {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return false;
  const [h, m] = timeLabel.format(new Date(t)).split(":").map(Number);
  const minutes = h * 60 + m;
  return (
    new Date(t).getUTCSeconds() === 0 &&
    new Date(t).getUTCMilliseconds() === 0 &&
    minutes % SLOT_MINUTES === 0 &&
    minutes >= DAY_START_HOUR * 60 &&
    minutes < DAY_END_HOUR * 60
  );
}

/**
 * Read the slots a borrower ticked: real slot starts, still to come, within
 * the two weeks. At least one, sorted, no repeats.
 */
export function parseAvailability(raw: unknown, now: Date = new Date()): { ok: true; slots: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: "Mark when you're free to collect it, so the committee can pick a time." };
  }
  if (raw.length > BOOKING_DAYS * SLOTS_PER_DAY) return { ok: false, error: "Too many times marked." };
  const days = slotDays(now);
  const last = days[days.length - 1].slots[SLOTS_PER_DAY - 1];
  const seen = new Set<string>();
  for (const value of raw) {
    if (typeof value !== "string") return { ok: false, error: "That availability couldn't be read." };
    const t = Date.parse(value);
    if (Number.isNaN(t)) return { ok: false, error: "That availability couldn't be read." };
    const iso = new Date(t).toISOString();
    if (!isSlotStart(iso)) return { ok: false, error: "Times must be on the quarter hour, between 9am and 9pm." };
    if (Date.parse(iso) > Date.parse(last)) return { ok: false, error: "Pick times in the next two weeks." };
    if (isOpenSlot(iso, now)) seen.add(iso);
  }
  if (seen.size === 0) return { ok: false, error: "All the times you marked have passed. Pick some later ones." };
  return { ok: true, slots: [...seen].sort() };
}

/** The ticked slots still to come, for showing a stored request. */
export function openAvailability(raw: unknown, now: Date = new Date()): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string" && isSlotStart(v) && isOpenSlot(v, now)).sort();
}
