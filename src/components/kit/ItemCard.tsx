"use client";

import { useState, type FormEvent } from "react";
import { DIRECT_LOAN_DAYS, ITEM_CONDITIONS, itemName, type ItemCondition, type ItemSummary, type TagLookup } from "@/lib/equipmentItems";
import { restrictionLabel } from "@/lib/kitCustody";
import { handoverProgress, plural, requestsWithRoom, STATUS_LABELS } from "@/lib/kitScan";
import { feedback } from "@/lib/nfc";
import { useKit, type ItemView, type Outcome } from "./KitLender";
import { ReportSummary, ResolveReportForm } from "./ConditionReports";
import { TagWriter } from "./TagWriter";
import { borrowerOf, CONDITION_LABELS, formatDays, formatWhen } from "./format";
import { MemberPicker, type PickedMember } from "./MemberPicker";

type Panel = "check_in" | "handover" | "hand_out" | "transfer" | "flag" | "delete" | null;
type Note = { type: "ok" | "queued" | "error"; text: string };

const ACTION_WORDS: Record<string, string> = {
  check_in: "Check in",
  check_out: "Hand over",
  hand_out: "Hand out",
  transfer: "Pass on",
  flag: "Flag",
  audit: "Audit",
};

/** A week from today, as the default due-back date for a direct hand-out. */
function weekOn(): string {
  return new Date(Date.now() + DIRECT_LOAN_DAYS * 24 * 60 * 60 * 1000).toLocaleDateString("en-CA");
}

/**
 * One tagged item: what it is, where it is, who has it, and the actions that
 * make sense for its status.
 */
export function ItemCard({ view }: { view: ItemView }) {
  const kit = useKit();
  const [item, setItem] = useState<ItemSummary>(view.item);
  const [loanCounts, setLoanCounts] = useState<{ itemsOut: number; quantity: number } | null>(
    view.loan ? { itemsOut: view.loan.items_out, quantity: view.loan.quantity } : null,
  );
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [condition, setCondition] = useState<ItemCondition | "">("");
  const [text, setText] = useState("");
  const [requestId, setRequestId] = useState("");
  const [recipient, setRecipient] = useState<PickedMember | null>(null);
  const [endDate, setEndDate] = useState("");
  const [resolving, setResolving] = useState<string | null>(null);

  if (!kit) return null;
  const reports = kit.reports.filter((r) => r.item_id === item.id);
  const name = itemName(item);
  const loan: TagLookup["loan"] | ItemSummary["loan"] = view.loan && item.loan?.request_id === view.loan.request_id ? view.loan : item.loan;
  const loanRequest = loan ? kit.requests.find((r) => r.id === loan.request_id) : undefined;
  const borrower = loan?.borrower || (loanRequest ? borrowerOf(loanRequest) : null);
  // Who has it in their hands, when it has been passed on from the borrower.
  const holder = item.status === "on_loan" ? (item.holder ?? null) : null;
  const restricted = restrictionLabel(item.restricted_to);
  const openRequests = requestsWithRoom(kit.requests, item.equipment_id, kit.queuedOut);

  function open(next: Panel) {
    setPanel(panel === next ? null : next);
    setResolving(null);
    setNote(null);
    setCondition(next === "flag" ? item.condition : "");
    setText("");
    setRequestId(next === "handover" && openRequests.length === 1 ? openRequests[0].id : "");
    setRecipient(null);
    setEndDate(next === "hand_out" ? weekOn() : "");
  }

  async function run(body: Parameters<NonNullable<typeof kit>["act"]>[1], done: string) {
    if (!kit) return;
    setBusy(true);
    const label = `${ACTION_WORDS[body.action]} ${item.asset_code}`;
    const outcome: Outcome = await kit.act(item.id, body, label);
    setBusy(false);
    if (outcome.kind === "error") {
      feedback("error");
      setNote({ type: "error", text: outcome.error });
      return;
    }
    feedback("ok");
    setPanel(null);
    if (outcome.kind === "queued") {
      if (outcome.item) setItem(outcome.item);
      setNote({
        type: "queued",
        text: outcome.warning
          ? `Saved on this phone with no signal, but the server may refuse it: ${outcome.warning}`
          : "No signal: saved on this phone, and sent when you're back online.",
      });
      return;
    }
    const { result } = outcome;
    if (result.item) setItem(result.item);
    if (result.loan) {
      setLoanCounts(
        result.loan.allBack && body.action === "check_in" ? null : { itemsOut: result.loan.itemsOut, quantity: result.loan.quantity },
      );
    }
    let msg = result.noop ? result.message || "Nothing to change." : done;
    if (result.loan && body.action === "check_out") msg += ` ${handoverProgress(result.loan.quantity, result.loan.itemsOut).label}.`;
    if (result.loan && body.action === "check_in") {
      msg += result.loan.allBack
        ? " Every tagged item on that loan is back; mark the request returned when you're done."
        : ` ${plural(result.loan.itemsOut, "tagged item")} still out on that loan.`;
    }
    setNote({ type: "ok", text: msg });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (panel === "check_in") {
      void run({ action: "check_in", condition: condition || undefined, notes: text.trim() || undefined }, `${name} checked in.`);
    } else if (panel === "handover" && requestId) {
      const req = kit?.requests.find((r) => r.id === requestId);
      void run({ action: "check_out", requestId }, `${name} handed over${req ? ` to ${borrowerOf(req)}` : ""}.`);
    } else if (panel === "hand_out" && recipient) {
      void run(
        { action: "hand_out", toMemberId: recipient.id, endDate: endDate || undefined, purpose: text.trim() || undefined },
        `${name} checked out to ${recipient.full_name ?? "them"}.`,
      );
    } else if (panel === "transfer" && recipient) {
      void run(
        { action: "transfer", toMemberId: recipient.id, notes: text.trim() || undefined },
        `${name} is down as being with ${recipient.full_name ?? "them"} now.`,
      );
    } else if (panel === "flag" && condition) {
      void run({ action: "flag", condition, notes: text.trim() || undefined }, `${name} marked ${CONDITION_LABELS[condition].toLowerCase()}.`);
    }
  }

  async function remove() {
    if (!kit) return;
    setBusy(true);
    const error = await kit.removeItem(item.id);
    setBusy(false);
    if (error) {
      feedback("error");
      setNote({ type: "error", text: error });
      return;
    }
    feedback("ok");
    kit.close();
  }

  const canCheckIn = item.status === "on_loan" || item.status === "missing";
  const canHandOver = item.status === "available" || item.status === "missing";
  // Handing kit to a named person needs a signal: they're told, and it can't wait in a queue.
  const online = kit.online && !view.offline;

  return (
    <div className="kit-card">
      <p className="event-section-title">{item.equipment_name}</p>
      <h3 id="kit-sheet-title">
        <span className="kit-asset">{item.asset_code}</span>
        {item.label ? <span className="kit-card-label">{item.label}</span> : null}
      </h3>
      {view.offline && (
        <p className="kit-card-offline" role="status">
          Offline: this is what the phone last saw. Changes are sent when you&apos;re back online.
        </p>
      )}

      <dl className="kit-facts">
        <div>
          <dt>Status</dt>
          <dd>
            <span className={`kit-tag is-${item.status}`}>{STATUS_LABELS[item.status]}</span>
          </dd>
        </div>
        <div>
          <dt>Condition</dt>
          <dd>
            <span className={`kit-tag is-${item.condition}`}>{CONDITION_LABELS[item.condition]}</span>
          </dd>
        </div>
        <div>
          <dt>Location</dt>
          <dd>{item.location || "Not set"}</dd>
        </div>
        <div>
          <dt>Last audited</dt>
          <dd>{formatWhen(item.last_audited_at)}</dd>
        </div>
        {loan && item.status === "on_loan" && (
          <div className="is-wide">
            <dt>On loan to</dt>
            <dd>
              {borrower ?? "A club member"} · {formatDays(loan.start_date, loan.end_date)}
              {loanCounts ? ` · ${loanCounts.itemsOut} of ${loanCounts.quantity} tagged items out` : ""}
            </dd>
          </div>
        )}
        {holder && holder.name !== borrower && (
          <div className="is-wide">
            <dt>With now</dt>
            <dd>{holder.name ?? "A club member"}</dd>
          </div>
        )}
        {restricted && (
          <div className="is-wide">
            <dt>Who can take it</dt>
            <dd>
              <span className="kit-tag is-restricted">{restricted}</span>
            </dd>
          </div>
        )}
        {item.notes && (
          <div className="is-wide">
            <dt>Notes</dt>
            <dd>{item.notes}</dd>
          </div>
        )}
      </dl>

      {reports.length > 0 && (
        <section className="kit-card-reports" aria-labelledby="kit-card-reports-title">
          <p id="kit-card-reports-title" className="event-section-title">
            {reports.length === 1 ? "Problem reported" : `${reports.length} problems reported`}
          </p>
          <ul className="kit-report-list">
            {reports.map((report) => (
              <li key={report.id} className="kit-report">
                <ReportSummary report={report} showKit={false} />
                {resolving === report.id ? (
                  <ResolveReportForm
                    report={report}
                    onCancel={() => setResolving(null)}
                    onResolved={(changed) => {
                      setResolving(null);
                      if (changed) {
                        setItem(changed);
                        kit.itemChanged(changed);
                      }
                      setNote({ type: "ok", text: "Report resolved." });
                      kit.reportsChanged();
                    }}
                  />
                ) : (
                  <div className="kit-report-actions">
                    <button
                      type="button"
                      className="kit-btn"
                      disabled={busy}
                      onClick={() => {
                        setResolving(report.id);
                        setPanel(null);
                        setNote(null);
                      }}
                    >
                      Resolve
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="kit-card-actions" role="group" aria-label="Actions">
        {kit.selfId && online && item.status !== "maintenance" && holder?.id !== kit.selfId && (
          <button
            type="button"
            className="kit-btn"
            disabled={busy}
            title="Scan to hold: down as with you, no booking"
            onClick={() =>
              void run(
                item.status === "on_loan"
                  ? { action: "transfer", toMemberId: kit.selfId!, notes: "Taken by a committee member" }
                  : { action: "hand_out", toMemberId: kit.selfId!, purpose: "Taken by a committee member" },
                `${name} is down as being with you now.`,
              )
            }
          >
            Take it myself
          </button>
        )}
        {canCheckIn && (
          <button type="button" className={`kit-btn${panel === "check_in" ? " is-open" : " primary"}`} disabled={busy} onClick={() => open("check_in")}>
            Check in
          </button>
        )}
        {canHandOver && (
          <button type="button" className={`kit-btn${panel === "handover" ? " is-open" : ""}`} disabled={busy} onClick={() => open("handover")}>
            Hand over
          </button>
        )}
        {/* Only grab-and-go kit goes to a member without a booking (lib/kitCustody). */}
        {canHandOver && online && item.self_serve && (
          <button type="button" className={`kit-btn${panel === "hand_out" ? " is-open" : ""}`} disabled={busy} onClick={() => open("hand_out")}>
            Hand to someone
          </button>
        )}
        {item.status === "on_loan" && online && item.self_serve && (
          <button type="button" className={`kit-btn${panel === "transfer" ? " is-open" : ""}`} disabled={busy} onClick={() => open("transfer")}>
            Pass to someone
          </button>
        )}
        <button type="button" className={`kit-btn${panel === "flag" ? " is-open" : ""}`} disabled={busy} onClick={() => open("flag")}>
          Flag
        </button>
        <button
          type="button"
          className="kit-btn"
          disabled={busy}
          onClick={() => void run({ action: "audit" }, `${name} marked as audited.`)}
        >
          Mark audited
        </button>
        {kit.canDelete && item.status !== "on_loan" && (
          <button
            type="button"
            className={`kit-btn${panel === "delete" ? " is-open" : " danger-text"}`}
            disabled={busy}
            onClick={() => open("delete")}
          >
            Delete item
          </button>
        )}
      </div>

      {panel === "delete" && (
        <div className="kit-form kit-card-panel">
          <p className="kit-card-empty">
            Delete {item.asset_code} and its history? Its tag is freed, so scanning it again starts a new item. Use this
            for a test tag, a sticker on the wrong thing, or kit that&apos;s gone for good. It can&apos;t be undone.
          </p>
          <div className="kit-card-submit">
            <button type="button" className="kit-btn" onClick={() => setPanel(null)}>
              Cancel
            </button>
            <button type="button" className="kit-btn danger" disabled={busy} onClick={() => void remove()}>
              {busy ? "Deleting…" : `Delete ${item.asset_code}`}
            </button>
          </div>
        </div>
      )}

      {panel && panel !== "delete" && (
        <form className="kit-form kit-card-panel" onSubmit={submit}>
          {panel === "check_in" && (
            <>
              <label className="kit-field">
                <span>Condition</span>
                <select value={condition} onChange={(e) => setCondition(e.target.value as ItemCondition | "")}>
                  <option value="">As before ({CONDITION_LABELS[item.condition].toLowerCase()})</option>
                  {ITEM_CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {CONDITION_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="kit-field">
                <span>Note (optional)</span>
                <input type="text" placeholder="e.g. Pole bag missing a peg" value={text} onChange={(e) => setText(e.target.value)} />
              </label>
            </>
          )}
          {panel === "handover" &&
            (openRequests.length ? (
              <label className="kit-field">
                <span>Hand over against</span>
                <select value={requestId} onChange={(e) => setRequestId(e.target.value)} required>
                  <option value="" disabled>
                    Choose an approved request
                  </option>
                  {openRequests.map((r) => (
                    <option key={r.id} value={r.id}>
                      {borrowerOf(r)} · {formatDays(r.start_date, r.end_date)} · {r.items?.length ?? 0} of {r.quantity} out
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="kit-card-empty">
                No booked pickup for {item.equipment_name.toLowerCase()} is waiting for kit. Book one first, or use Hand to
                someone to check it out to them directly.
              </p>
            ))}
          {panel === "hand_out" && (
            <>
              <p className="kit-card-empty">Check it out of storage straight to someone, with no request first.</p>
              <MemberPicker label="Who's taking it" value={recipient} onChange={setRecipient} />
              <div className="kit-form-row">
                <label className="kit-field">
                  <span>Back by</span>
                  <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
                </label>
                <label className="kit-field">
                  <span>What for (optional)</span>
                  <input type="text" placeholder="e.g. Peak District trip" value={text} onChange={(e) => setText(e.target.value)} />
                </label>
              </div>
            </>
          )}
          {panel === "transfer" && (
            <>
              <p className="kit-card-empty">
                Record it passing from {holder?.name ?? borrower ?? "whoever has it"} to someone else. It stays on the
                original loan. (They can also scan it themselves to confirm.)
              </p>
              <MemberPicker label="Who has it now" value={recipient} onChange={setRecipient} />
              <label className="kit-field">
                <span>Note (optional)</span>
                <input type="text" placeholder="e.g. Swapped tents at the campsite" value={text} onChange={(e) => setText(e.target.value)} />
              </label>
            </>
          )}
          {panel === "flag" && (
            <>
              <label className="kit-field">
                <span>Condition</span>
                <select value={condition} onChange={(e) => setCondition(e.target.value as ItemCondition)} required>
                  {ITEM_CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {CONDITION_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="kit-field">
                <span>What&apos;s wrong (optional)</span>
                <input type="text" placeholder="e.g. Zip sticks on the inner door" value={text} onChange={(e) => setText(e.target.value)} />
              </label>
            </>
          )}
          {!(panel === "handover" && !openRequests.length) && (
            <div className="kit-card-submit">
              <button type="button" className="kit-btn" onClick={() => setPanel(null)}>
                Cancel
              </button>
              <button
                type="submit"
                className="kit-btn primary"
                disabled={busy || (panel === "handover" && !requestId) || ((panel === "hand_out" || panel === "transfer") && !recipient)}
              >
                {busy
                  ? "Saving…"
                  : panel === "check_in"
                    ? "Check in"
                    : panel === "handover" || panel === "hand_out"
                      ? "Hand over"
                      : panel === "transfer"
                        ? "Record handover"
                        : "Save"}
              </button>
            </div>
          )}
        </form>
      )}

      {!panel && <TagWriter item={item} uid={item.tag_uid} />}

      {note && (
        <p className={`kit-card-note is-${note.type}`} role={note.type === "error" ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </div>
  );
}
