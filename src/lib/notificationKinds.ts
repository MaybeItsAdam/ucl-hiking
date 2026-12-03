/**
 * Notification kinds and their labels. Kept apart from notify.ts, which is
 * server-only (it signs Google tokens with node:crypto), so client components
 * can import these without pulling server code into the browser bundle.
 */

export const NOTIFICATION_KINDS = ["event_changed", "reminder", "kit", "leader", "broadcast"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_LABELS: Record<NotificationKind, { label: string; hint: string; optional: boolean }> = {
  event_changed: { label: "Walk changes", hint: "A walk you're on is moved or cancelled.", optional: false },
  reminder: { label: "Day-before reminders", hint: "Meet time, kit and the forecast.", optional: true },
  kit: { label: "Kit", hint: "Your request is approved or declined, a loan is overdue, or (for kit principals) someone reports a problem.", optional: true },
  leader: { label: "Leading", hint: "You're made leader or backmarker of a walk.", optional: true },
  broadcast: { label: "Club news", hint: "Messages from the committee.", optional: true },
};

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === "string" && NOTIFICATION_KINDS.includes(value as NotificationKind);
}
