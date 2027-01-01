import { NextResponse } from "next/server";
import { getEventPlan } from "@/lib/eventPlans";
import { getEvent } from "@/lib/events";
import { buildCalendar, toIcsEvent } from "@/lib/ics";
import { handoffKey, readHandoffKey } from "@/lib/icsHandoff";
import { getCurrentMember } from "@/lib/session";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import type { Member } from "@/lib/types";
import { canSeeEvent, viewerOf } from "@/lib/walkVisibility";

type Params = { params: Promise<{ id: string }> };
type Viewing = Pick<Member, "membership_tier" | "governance_role" | "is_walk_leader">;

/** The member a handoff key was made for, if they're still a current member. */
async function handoffMember(key: string, eventId: string): Promise<Viewing | null> {
  const memberId = readHandoffKey(key, eventId);
  if (!memberId || !isSupabaseConfigured()) return null;
  const { data } = await getSupabaseAdmin()
    .from("members")
    .select("revoked_at, membership_expires_at, membership_tier, governance_role, is_walk_leader")
    .eq("id", memberId)
    .maybeSingle();
  if (!data || data.revoked_at || (data.membership_expires_at && new Date(data.membership_expires_at) < new Date())) return null;
  return data as Viewing;
}

/** One event as a .ics file, for "Add to calendar". */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const key = new URL(request.url).searchParams.get("key");
  const member = key ? await handoffMember(key, id) : await getCurrentMember();
  if (!member) {
    return key
      ? new NextResponse("This link has expired. Go back to the app and tap Add to calendar again.", { status: 401 })
      : NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }

  const event = await getEvent(id);
  if (!event || !(await canSeeEvent(event, viewerOf(member)))) return NextResponse.json({ error: "No such event." }, { status: 404 });
  const plan = await getEventPlan(event.suu_event_id);
  const entry = toIcsEvent(event, { meetPoint: plan?.meet_point, meetAt: plan?.meet_at });
  if (!entry) return NextResponse.json({ error: "This event has no date yet." }, { status: 409 });

  const slug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "event";
  return new NextResponse(buildCalendar([entry], event.title), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      // Safari shows its "add to calendar" sheet for one it opens, rather than saving a file.
      "Content-Disposition": `${key ? "inline" : "attachment"}; filename="${slug}.ics"`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** A link to this event's .ics that works outside the app, for fifteen minutes. */
export async function POST(_request: Request, { params }: Params) {
  const member = await getCurrentMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { id } = await params;
  return NextResponse.json(
    { path: `/api/events/${encodeURIComponent(id)}/ics?key=${handoffKey(member.id, id)}` },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
