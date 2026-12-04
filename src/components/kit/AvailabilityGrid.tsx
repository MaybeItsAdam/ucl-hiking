"use client";

import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { isOpenSlot, slotDays, slotLabel, slotTime, SLOT_MINUTES, type SlotDay } from "@/lib/kitSlots";

const WEEK = 7;

interface MarkProps {
  mode: "mark";
  /** The ticked slots (ISO starts). */
  value: string[];
  onChange: (next: string[]) => void;
}

interface PickProps {
  mode: "pick";
  /** The slots the borrower ticked: the only ones that can be picked. */
  available: string[];
  /** The chosen slot, or null. */
  value: string | null;
  onChange: (slot: string) => void;
}

/**
 * The booking availability grid, a week at a time: days across, 15-minute
 * slots from 9am to 9pm down.
 *
 * - mark: the borrower drags (or taps) over every time they could meet to
 *   collect the kit. A day's heading ticks or clears the whole day.
 * - pick: a committee member sees those times and taps one for the handover.
 *
 * Dragging paints with the state of the first cell touched, so a drag that
 * starts on a ticked cell clears. The grid itself doesn't scroll the page on
 * touch (so a drag paints); the time column on the left does.
 */
export function AvailabilityGrid(props: MarkProps | PickProps) {
  const [now] = useState(() => new Date());
  const days = useMemo(() => slotDays(now), [now]);
  const ticked = useMemo(() => new Set(props.mode === "mark" ? props.value : props.available), [props]);
  const firstWeek = useMemo(() => {
    if (props.mode !== "pick") return 0;
    const first = [...ticked].sort()[0];
    const index = first ? days.findIndex((d) => d.slots.includes(first)) : 0;
    return index >= WEEK ? 1 : 0;
  }, [props.mode, ticked, days]);
  const [week, setWeek] = useState(firstWeek);
  const shown = days.slice(week * WEEK, week * WEEK + WEEK);
  const paint = useRef<{ on: boolean; touched: Set<string> } | null>(null);

  const rows = shown[0]?.slots.length ?? 0;

  function apply(slot: string, on: boolean) {
    if (props.mode !== "mark") return;
    const next = new Set(props.value);
    if (on) next.add(slot);
    else next.delete(slot);
    props.onChange([...next].sort());
  }

  function slotFromPoint(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const slot = el?.closest<HTMLElement>("[data-slot]")?.dataset.slot ?? null;
    return slot && isOpenSlot(slot, now) ? slot : null;
  }

  function down(e: ReactPointerEvent, slot: string) {
    if (props.mode !== "mark" || !isOpenSlot(slot, now)) return;
    e.preventDefault();
    const on = !ticked.has(slot);
    paint.current = { on, touched: new Set([slot]) };
    apply(slot, on);
  }

  function move(e: ReactPointerEvent) {
    const p = paint.current;
    if (!p || props.mode !== "mark") return;
    const slot = slotFromPoint(e.clientX, e.clientY);
    if (!slot || p.touched.has(slot)) return;
    p.touched.add(slot);
    const next = new Set(props.value);
    for (const s of p.touched) {
      if (p.on) next.add(s);
      else next.delete(s);
    }
    props.onChange([...next].sort());
  }

  function up() {
    paint.current = null;
  }

  function toggleDay(day: SlotDay) {
    if (props.mode !== "mark") return;
    const open = day.slots.filter((s) => isOpenSlot(s, now));
    const allOn = open.length > 0 && open.every((s) => ticked.has(s));
    const next = new Set(props.value);
    for (const s of open) {
      if (allOn) next.delete(s);
      else next.add(s);
    }
    props.onChange([...next].sort());
  }

  const count = props.mode === "mark" ? props.value.length : props.available.length;

  return (
    <div className={`slot-grid is-${props.mode}`}>
      <div className="slot-grid-bar">
        <button
          type="button"
          className="kit-btn slot-grid-nav"
          disabled={week === 0}
          onClick={() => setWeek(0)}
          aria-label="This week"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="slot-grid-range">
          {shown[0]?.label} – {shown[shown.length - 1]?.label}
        </span>
        <button
          type="button"
          className="kit-btn slot-grid-nav"
          disabled={week === 1}
          onClick={() => setWeek(1)}
          aria-label="Next week"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="slot-grid-body" onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}>
        <div className="slot-grid-times" aria-hidden="true">
          <span className="slot-grid-corner" />
          {Array.from({ length: rows }, (_, i) => (
            <span key={i} className={`slot-grid-time${(i * SLOT_MINUTES) % 60 === 0 ? " is-hour" : ""}`}>
              {(i * SLOT_MINUTES) % 60 === 0 && shown[0] ? slotTime(shown[0].slots[i]) : ""}
            </span>
          ))}
        </div>
        {shown.map((day) => (
          <div key={day.date} className="slot-grid-day" role="group" aria-label={day.label}>
            {props.mode === "mark" ? (
              <button type="button" className="slot-grid-head" onClick={() => toggleDay(day)} title="Tick or clear the whole day">
                {day.label}
              </button>
            ) : (
              <span className="slot-grid-head">{day.label}</span>
            )}
            {day.slots.map((slot, i) => {
              const open = isOpenSlot(slot, now);
              const on = ticked.has(slot);
              const picked = props.mode === "pick" && props.value === slot;
              const hour = (i * SLOT_MINUTES) % 60 === 0;
              const cls = `slot-grid-cell${hour ? " is-hour" : ""}${on ? " is-on" : ""}${picked ? " is-picked" : ""}${open ? "" : " is-past"}`;
              if (props.mode === "pick") {
                return (
                  <button
                    key={slot}
                    type="button"
                    className={cls}
                    disabled={!open || !on}
                    aria-pressed={picked}
                    aria-label={`${slotLabel(slot)}${on ? ", free" : ""}`}
                    onClick={() => props.onChange(slot)}
                  />
                );
              }
              return (
                <button
                  key={slot}
                  type="button"
                  data-slot={slot}
                  className={cls}
                  disabled={!open}
                  aria-pressed={on}
                  aria-label={slotLabel(slot)}
                  onPointerDown={(e) => down(e, slot)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      apply(slot, !on);
                    }
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>

      <p className="slot-grid-foot">
        {props.mode === "mark"
          ? count
            ? `${count} × 15 min marked. Drag over more, or tap a day to fill it.`
            : "Drag over every time you could meet, 9am to 9pm. Tap a day to fill it."
          : props.value
            ? `Meeting ${slotLabel(props.value)}.`
            : count
              ? "Tap one of the green times to meet them."
              : "None of the times they gave are still to come. Ask them for more, or pick a time below."}
      </p>
    </div>
  );
}
