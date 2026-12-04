import { lookupByTag, readTakeBookings, normalizeTagUid, toPublicView } from "@/lib/equipmentItems";
import { json, requireMember, takeActorOf } from "../../lender";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What a scanned tag is. Anyone signed in may ask: kit handlers get
 * `{ item, equipment, loan }`, everyone else the public view (what it is and
 * who has it; see toPublicView). 404 `{ unregistered: true, uid }` for a tag
 * on no item.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ uid: string }> }) {
  const auth = await requireMember();
  if (!auth.ok) return auth.response;
  const { uid: raw } = await params;
  const uid = normalizeTagUid(decodeURIComponent(raw));
  if (!uid) return json({ error: "That doesn't look like an NFC tag ID." }, 400);
  try {
    const found = await lookupByTag(auth.supabase, uid);
    if (!found) return json({ unregistered: true, uid }, 404);
    if (auth.handlesKit) return json(found);
    const bookings = await readTakeBookings(auth.supabase, auth.member.id, found.item.equipment_id).catch(() => []);
    return json(toPublicView(found.item, takeActorOf(auth), bookings));
  } catch (err) {
    console.error(`[equipment/items] tag lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    return json({ error: "Failed to look up the tag" }, 500);
  }
}
