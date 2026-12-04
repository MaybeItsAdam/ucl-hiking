import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { can, profileOf } from "@/lib/access";
import { itemsOutByRequest } from "@/lib/equipmentItems";
import { holdsStock, mayHold, restrictionError } from "@/lib/kitCustody";
import { canHandleKit, kitHandlerIds } from "@/lib/kitHandlers";
import { parseAvailability, slotLabel } from "@/lib/kitSlots";
import { notify } from "@/lib/notify";
import { getCurrentMember } from "@/lib/session";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";

function secretMatches(provided: string | null): boolean {
  const expected = process.env.MEMBER_SYNC_SECRET;
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  const isSync = secretMatches(request.headers.get("x-member-sync-secret"));
  let member = null;
  // Everyone who handles kit sees every request: they book the pickups, hand
  // the kit over and take it back. Anyone else sees their own.
  let isCommittee = false;

  if (isSync) {
    isCommittee = true;
  } else {
    member = await getCurrentMember();
    if (!member) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    isCommittee = can(profileOf(member), "review_equipment_requests") || (await canHandleKit(member));
  }

  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV !== "production") {
      const { getDevEquipmentRequests } = await import("@/lib/dev-store");
      return NextResponse.json({ requests: getDevEquipmentRequests(member?.id, isCommittee) });
    }
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();

  let query = supabase
    .from("equipment_requests")
    .select(`
      *,
      equipment:equipment_id(*),
      member:member_id(id, email, full_name, membership_tier),
      pickup_with:pickup_with_member_id(id, full_name)
    `)
    .order("created_at", { ascending: false });

  if (!isCommittee && member) {
    query = query.eq("member_id", member.id);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: "Failed to fetch equipment requests" }, { status: 500 });
  }

  const requests = data || [];

  // Tagged items handed over against each approved loan (additive; skipped
  // quietly if the items table isn't there yet).
  const approvedIds = requests.filter((r) => holdsStock(r.status)).map((r) => r.id as string);
  if (approvedIds.length) {
    try {
      const byRequest = await itemsOutByRequest(supabase, approvedIds);
      for (const r of requests) {
        if (holdsStock(r.status)) r.items = byRequest.get(r.id) ?? [];
      }
    } catch (err) {
      console.warn(`[equipment/requests] items not attached: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return NextResponse.json({ requests });
}

export async function POST(request: Request) {
  const member = await getCurrentMember();
  if (!member) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const profile = {
    membershipTier: member.membership_tier,
    governanceRole: member.governance_role,
    isWalkLeader: member.is_walk_leader,
  };

  if (!can(profile, "request_equipment")) {
    return NextResponse.json(
      { error: "Booking kit is for explorers, walk leaders and the committee." },
      { status: 403 },
    );
  }


  let body: {
    equipmentId?: unknown;
    quantity?: unknown;
    startDate?: unknown;
    endDate?: unknown;
    purpose?: unknown;
    eventSuuId?: unknown;
    availability?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const equipmentId = typeof body.equipmentId === "string" ? body.equipmentId.trim() : "";
  const quantity = typeof body.quantity === "number" && body.quantity > 0 ? Math.floor(body.quantity) : 1;
  const startDate = typeof body.startDate === "string" ? body.startDate.trim() : "";
  const endDate = typeof body.endDate === "string" ? body.endDate.trim() : "";
  const purpose = typeof body.purpose === "string" ? body.purpose.trim() : "";
  const eventSuuId = typeof body.eventSuuId === "string" && body.eventSuuId.trim() ? body.eventSuuId.trim() : null;

  if (!equipmentId || !startDate || !endDate || !purpose) {
    return NextResponse.json(
      { error: "Equipment item, start date, end date, and borrowing purpose are required" },
      { status: 400 },
    );
  }

  if (new Date(endDate) < new Date(startDate)) {
    return NextResponse.json({ error: "End date must be on or after start date" }, { status: 400 });
  }

  // When they could meet to collect it: the committee picks one of these.
  const availability = parseAvailability(body.availability);
  if (!availability.ok) return NextResponse.json({ error: availability.error }, { status: 400 });

  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV !== "production") {
      const { createDevEquipmentRequest } = await import("@/lib/dev-store");
      const req = createDevEquipmentRequest(member.id, equipmentId, quantity, startDate, endDate, purpose);
      return NextResponse.json({ ok: true, request: req });
    }
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  const { data: item, error: itemError } = await supabase
    .from("equipment")
    .select("id, name, available_quantity, restricted_to, self_serve")
    .eq("id", equipmentId)
    .single();

  if (itemError || !item) {
    return NextResponse.json({ error: "Equipment item not found" }, { status: 404 });
  }

  // Restricted kit (drones): only the roles it's restricted to may ask. A role
  // preview counts as the role previewed, so the check is what they'd see.
  if (!mayHold(item.restricted_to, member.governance_role)) {
    return NextResponse.json({ error: restrictionError(item.name, item.restricted_to) }, { status: 403 });
  }

  // Radios and first-aid kits aren't booked: a walk leader scans one to take it.
  if (item.self_serve) {
    return NextResponse.json(
      { error: `${item.name} isn't booked: a walk leader scans it to take it. Ask a walk leader or a committee member.` },
      { status: 409 },
    );
  }

  if (eventSuuId) {
    const { data: walk } = await supabase.from("events").select("id").eq("suu_event_id", eventSuuId).maybeSingle();
    if (!walk) return NextResponse.json({ error: "That walk wasn't found" }, { status: 404 });
  }

  if (item.available_quantity < quantity) {
    return NextResponse.json(
      { error: `Requested quantity (${quantity}) exceeds currently available stock (${item.available_quantity})` },
      { status: 400 },
    );
  }

  const { data, error } = await supabase
    .from("equipment_requests")
    .insert({
      member_id: member.id,
      equipment_id: equipmentId,
      quantity,
      start_date: startDate,
      end_date: endDate,
      purpose,
      status: "pending",
      availability: availability.slots,
      // Only when set, so a borrow still works before the column's migration has run.
      ...(eventSuuId ? { event_suu_id: eventSuuId } : {}),
    })
    .select(`*, equipment:equipment_id(*)`)
    .single();

  if (error) {
    return NextResponse.json({ error: "Failed to submit equipment borrow request" }, { status: 500 });
  }

  await supabase.from("audit_log").insert({
    actor_member_id: member.id,
    action: "create_equipment_request",
    target_type: "equipment_requests",
    target_id: data.id,
    metadata: { equipment_id: equipmentId, quantity, start_date: startDate, end_date: endDate, event: eventSuuId },
  });

  // Every committee member hears, and whoever is free picks a time.
  const slots = availability.slots;
  const committee = (await kitHandlerIds(supabase)).filter((id) => id !== member.id);
  await notify(committee, {
    kind: "kit",
    title: `Kit booking: ${member.full_name ?? "a member"} wants ${quantity > 1 ? `${quantity} × ` : ""}${item.name}`,
    body: `Free ${slots.length} time${slots.length === 1 ? "" : "s"} from ${slotLabel(slots[0])}. Pick one to meet them.`,
    url: "/portal/equipment",
  });

  return NextResponse.json({ ok: true, request: data });
}
