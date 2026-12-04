import { applyItemAction, clampAt, cleanClientId, lookupById, readTakeBookings, toPublicView, type ActionInput } from "@/lib/equipmentItems";
import { planTake } from "@/lib/kitCustody";
import { tellCustodyChange } from "../../custody";
import { json, readJson, requireMember, takeActorOf } from "../../lender";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Scan to hold: the member scanned this item and takes it. What that means
 * depends on the kit and who they are (planTake in lib/kitCustody):
 *
 * - a radio or first-aid kit, by a walk leader: off the shelf (a direct loan
 *   of one) or from whoever has it (a handover);
 * - booked kit, by its borrower at their pickup: checked out on their booking;
 * - anything, by the committee: to themselves.
 *
 * Holding the tag is the proof, so the person taking it is the one who scans.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMember();
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const read = await readJson(request);
  if (!read.ok) return read.response;
  const body = (read.body ?? {}) as Record<string, unknown>;

  const found = await lookupById(auth.supabase, id).catch(() => null);
  if (!found) return json({ error: "That item isn't registered." }, 404);

  const actor = takeActorOf(auth);
  const item = found.item;
  const bookings = await readTakeBookings(auth.supabase, auth.member.id, item.equipment_id).catch(() => []);
  const plan = planTake(
    {
      status: item.status,
      holder_member_id: item.holder?.id ?? null,
      holder_name: item.holder?.name ?? null,
      equipment_id: item.equipment_id,
      equipment_name: item.equipment_name,
      self_serve: Boolean(item.self_serve),
      restricted_to: item.restricted_to ?? null,
    },
    actor,
    bookings,
  );
  if (!plan.ok) return json({ error: plan.error }, plan.status);

  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) || undefined : undefined;
  const input: ActionInput =
    plan.action === "check_out"
      ? { action: "check_out", requestId: plan.requestId }
      : plan.action === "transfer"
        ? { action: "transfer", toMemberId: auth.member.id, notes }
        : { action: "hand_out", toMemberId: auth.member.id, purpose: notes ?? "Taken by scanning" };

  const result = await applyItemAction(auth.supabase, item.id, input, {
    actorId: auth.member.id,
    clientId: cleanClientId(body.clientId),
    at: clampAt(body.at),
  });
  if (!result.ok) return json({ error: result.error }, result.status);
  await tellCustodyChange(auth.supabase, result, input.action, auth.member.id);

  const message =
    result.message ??
    (plan.action === "check_out" && result.loan
      ? result.loan.itemsOut < result.loan.quantity
        ? `It's yours now. Scan the next one: ${result.loan.itemsOut} of ${result.loan.quantity} taken.`
        : "It's yours now. Bring it back to a committee member when you're done."
      : item.self_serve
        ? "It's yours now. Pass it on by having the next walk leader scan it, or give it back to the committee."
        : "It's down as being with you now.");
  return json({ ok: true, ...toPublicView(result.item, actor, []), message });
}
