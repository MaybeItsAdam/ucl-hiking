import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A short-lived key for one member to fetch one event's .ics with no session.
 * The iPhone app can't download files itself, so Safari fetches it, and Safari
 * doesn't have the app's cookie. The key names the member, so the route checks
 * again that they're still a member who may see the event.
 */
export const HANDOFF_MS = 15 * 60 * 1000;

function sign(memberId: string, eventId: string, expires: number): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
  return createHmac("sha256", secret).update(`event-ics:${memberId}:${eventId}:${expires}`).digest("base64url");
}

export function handoffKey(memberId: string, eventId: string, now = Date.now()): string {
  const expires = now + HANDOFF_MS;
  return `${memberId}.${expires}.${sign(memberId, eventId, expires)}`;
}

/** The member a key was made for, if it's genuine, for this event and still in date. */
export function readHandoffKey(key: string, eventId: string, now = Date.now()): string | null {
  const [memberId, expiry, signature, extra] = key.split(".");
  const expires = Number(expiry);
  if (!memberId || !signature || extra !== undefined || !Number.isInteger(expires)) return null;
  if (expires <= now || expires > now + HANDOFF_MS) return null;
  const expected = Buffer.from(sign(memberId, eventId, expires));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? memberId : null;
}
