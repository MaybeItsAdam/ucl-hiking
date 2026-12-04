"use client";

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Nfc,
  Package,
  Plus,
  FileSpreadsheet,
  Search,
  X,
} from "lucide-react";
import type { GovernanceRole } from "@/lib/access";
import type { Equipment, EquipmentCondition, EquipmentRequest, EquipmentRequestStatus, SUEvent } from "@/lib/types";
import {
  mayHold,
  RESTRICTION_PRESET_LABELS,
  RESTRICTION_PRESETS,
  restrictionLabel,
  restrictionPreset,
  type RestrictionPreset,
} from "@/lib/kitCustody";
import { eventDetails } from "@/lib/eventDetails";
import { londonDay } from "@/lib/weather";
import { Sheet } from "./Sheet";
import { readCache, writeCache } from "@/lib/client-cache";
import { useAppRefresh } from "@/lib/refresh";
import { fetchWithin } from "@/lib/fetchWithin";
import { keepPageOffline } from "@/lib/keepOffline";
import { LENDER_KEEP_MS, readLenderSnapshot, storeLenderSnapshot } from "@/lib/kitOffline";
import { looksOffline } from "@/lib/kitScan";
import { KitLenderProvider } from "./kit/KitLender";
import { ItemLinkOpener, KitScanBar, TaggedItemsList } from "./kit/KitControls";
import { MemberPicker, type PickedMember } from "./kit/MemberPicker";
import { MemberScan } from "./kit/MemberScan";
import { AvailabilityGrid } from "./kit/AvailabilityGrid";
import { openAvailability, slotLabel } from "@/lib/kitSlots";
import { ReportSummary, ResolveReportForm } from "./kit/ConditionReports";
import {
  MAX_DESCRIPTION,
  REPORT_SEVERITIES,
  SEVERITY_LABELS,
  canReportOn,
  type ConditionReport,
  type LoanItemOption,
  type ReportSeverity,
} from "@/lib/kitReports";

type Tab = "catalog" | "requests" | "active_loans" | "my_requests";
type StockFilter = "all" | "in_stock" | "out_of_stock" | "needs_repair";
type RequestFilter = "pending" | "booked" | "approved" | "returned" | "rejected" | "all";
type Message = { type: "success" | "error"; text: string };

const CATEGORIES = [
  "Tents & Shelter",
  "Footwear & Boots",
  "Rucksacks & Bags",
  "Navigation & Safety",
  "Cooking & Stoves",
  "Sleeping Gear",
  "General & Other",
];

const CONDITION_LABELS: Record<EquipmentCondition, string> = {
  excellent: "Excellent",
  good: "Good",
  fair: "Fair",
  needs_repair: "Needs repair",
};

/** What each condition grade means to someone deciding whether to borrow. */
const CONDITION_HINTS: Record<EquipmentCondition, string> = {
  excellent: "As new, no visible wear.",
  good: "Some light wear, works as it should.",
  fair: "Noticeably worn but still safe to use. Check it over before you go.",
  needs_repair: "Damaged and can't be lent until it's fixed.",
};

const STATUS_LABELS: Record<EquipmentRequestStatus, string> = {
  pending: "Pending",
  booked: "Booked",
  approved: "On loan",
  rejected: "Declined",
  returned: "Returned",
  cancelled: "Cancelled",
};

const STOCK_FILTERS: { value: StockFilter; label: string; test: (item: Equipment) => boolean }[] = [
  { value: "all", label: "All", test: () => true },
  { value: "in_stock", label: "In stock", test: (item) => item.available_quantity > 0 },
  { value: "out_of_stock", label: "Out", test: (item) => item.available_quantity === 0 },
  { value: "needs_repair", label: "Needs repair", test: (item) => item.condition === "needs_repair" },
];

const REQUEST_FILTERS: { value: RequestFilter; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "booked", label: "Booked" },
  { value: "approved", label: "On loan" },
  { value: "returned", label: "Returned" },
  { value: "rejected", label: "Declined" },
  { value: "all", label: "All" },
];

const NETWORK_ERROR = "Couldn't reach the server. Check your connection and try again.";

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const pickupFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
});

/** "Fri 21 Nov, 18:30 · Main quad · with Sam": a booked pickup in one line. */
function pickupLine(request: EquipmentRequest): string | null {
  if (!request.pickup_at) return null;
  const when = pickupFormat.format(new Date(request.pickup_at));
  const withName = request.pickup_with?.full_name;
  return [when, request.pickup_location, withName ? `with ${withName}` : null].filter(Boolean).join(" · ");
}

/** A datetime-local value for London wall-clock time, rounded to the next half hour. */
function nextHalfHour(): string {
  const t = new Date(Math.ceil(Date.now() / (30 * 60 * 1000)) * 30 * 60 * 1000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(t)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** A stored pickup time back as a datetime-local value (London). */
function toLocalInput(iso: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** "3–5 Oct", "30 Sept – 2 Oct": the month once when both ends share it. */
function formatRange(start: string, end: string): string {
  // Plain YYYY-MM-DD: read as local days, not UTC midnight.
  const from = new Date(`${start}T00:00:00`);
  const to = new Date(`${end}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return `${start} – ${end}`;
  if (start === end) return shortDate.format(from);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${from.getDate()}–${shortDate.format(to)}`;
  return `${shortDate.format(from)} – ${shortDate.format(to)}`;
}

/** Today as YYYY-MM-DD in the phone's own time zone, for date inputs and due dates. */
function localToday(): string {
  return new Date().toLocaleDateString("en-CA");
}

interface ItemDraft {
  id?: string;
  name: string;
  category: string;
  description: string;
  total: number;
  available: number;
  condition: EquipmentCondition;
  /** Who may take it out. "custom" is a restriction set some other way, left as it is. */
  restriction: RestrictionPreset | "custom";
  /** Grab-and-go: walk leaders scan it to take it, no booking. */
  selfServe: boolean;
}

const BLANK_ITEM: ItemDraft = {
  name: "",
  category: CATEGORIES[0],
  description: "",
  total: 2,
  available: 2,
  condition: "good",
  restriction: "anyone",
  selfServe: false,
};

interface BookingDraft {
  request: EquipmentRequest;
  /** datetime-local, London time. */
  at: string;
  location: string;
  with: PickedMember | null;
  /** The borrower's slot picked from the grid, or null for a time typed in. */
  slot: string | null;
}

/** Tagged kit in your hands, from GET /api/equipment/items/held. */
interface HeldItem {
  id: string;
  asset_code: string;
  label: string | null;
  equipment_name: string;
  loan: { request_id: string; borrower: string | null; end_date: string } | null;
}

interface BorrowDraft {
  item: Equipment;
  quantity: number;
  start: string;
  end: string;
  purpose: string;
  eventSuuId: string;
  /** The 15-minute slots they could meet in to collect it. */
  availability: string[];
}

interface ReportDraft {
  request: EquipmentRequest;
  severity: ReportSeverity | "";
  description: string;
  itemId: string;
  /** Tagged items that went out on the loan; null while loading. */
  items: LoanItemOption[] | null;
}

/** An upcoming walk kit can be booked against. */
interface WalkOption {
  suuId: string;
  name: string;
  start: string;
  end: string;
}

interface EquipmentPortalProps {
  memberId: string;
  /** For restricted kit: whether this member may borrow it. */
  memberRole?: GovernanceRole | null;
  /** Principals keep the inventory (and write off loans); everyone else here borrows it. */
  isPrincipal: boolean;
  /**
   * Handles kit: committee, principals, admins and anyone granted it. Books
   * pickups, scans kit out of storage and back in, hands it to people.
   */
  isKitHandler?: boolean;
  /** May ask to borrow (explorers and committee). False for a member who only scans. */
  canBorrow?: boolean;
  initialTab?: Tab | "committee_review";
  onTabChange?: (tab: Tab) => void;
}

/**
 * The equipment locker. Borrowers browse what is in and ask for it; principals
 * keep the inventory, work through the request queue and check kit back in.
 *
 * Every list is a single hairline-ruled column that reads the same on a phone
 * and a laptop, so there is one layout to maintain rather than a table and a
 * card view kept in step.
 */
const EQUIPMENT_CACHE_KEY = "equipment";
/** How long to wait for the lists before falling back to the saved copy. */
const LOAD_MS = 10000;
type EquipmentCache = { items: Equipment[]; requests: EquipmentRequest[] };

const NO_REPORTS: ConditionReport[] = [];

export function EquipmentPortal({
  memberId,
  memberRole = null,
  isPrincipal,
  isKitHandler = false,
  canBorrow = true,
  initialTab = "catalog",
  onTabChange,
}: EquipmentPortalProps) {
  /** Has the scanner: principals, and the committee or anyone granted it. */
  const scans = isPrincipal || isKitHandler;
  const [internalTab, setInternalTab] = useState<Tab>(initialTab === "committee_review" ? "requests" : initialTab);
  const tab = onTabChange ? (initialTab === "committee_review" ? "requests" : initialTab) : internalTab;
  const selectTab = (next: Tab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [cached] = useState(() => readCache<EquipmentCache>(EQUIPMENT_CACHE_KEY));
  const [items, setItems] = useState<Equipment[]>(cached?.items ?? []);
  const [requests, setRequests] = useState<EquipmentRequest[]>(cached?.requests ?? []);
  const [loaded, setLoaded] = useState(Boolean(cached));
  const [today, setToday] = useState(cached ? localToday() : "");
  const [msg, setMsg] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [stock, setStock] = useState<StockFilter>("all");
  const [requestFilter, setRequestFilter] = useState<RequestFilter>("pending");

  const [borrow, setBorrow] = useState<BorrowDraft | null>(null);
  const [walks, setWalks] = useState<WalkOption[] | null>(null);
  const [itemDraft, setItemDraft] = useState<ItemDraft | null>(null);
  const [deleting, setDeleting] = useState<Equipment | null>(null);
  const [declining, setDeclining] = useState<EquipmentRequest | null>(null);
  const [declineNotes, setDeclineNotes] = useState("");
  const [confirmReturn, setConfirmReturn] = useState<EquipmentRequest | null>(null);
  const [reports, setReports] = useState<ConditionReport[]>([]);
  const [reporting, setReporting] = useState<ReportDraft | null>(null);
  const [resolvingReport, setResolvingReport] = useState<ConditionReport | null>(null);
  const [booking, setBooking] = useState<BookingDraft | null>(null);
  const [held, setHeld] = useState<HeldItem[]>([]);
  /** The member's scanner (anyone who doesn't handle kit); `itemId` opens on an item. */
  const [memberScan, setMemberScan] = useState<{ itemId: string | null } | null>(null);
  /** `?item=<id>`: a link to one item (from a tag or a notification). */
  const [linkItem, setLinkItem] = useState<string | null>(null);

  const [showSheets, setShowSheets] = useState(false);
  const [sheetsUrl, setSheetsUrl] = useState("");
  const [sheetsId, setSheetsId] = useState("");
  const [sheetsConfigured, setSheetsConfigured] = useState(false);
  const [syncing, setSyncing] = useState<"push" | "pull" | null>(null);

  /**
   * With no signal, a lender's phone falls back to the kit types and approved
   * loans it saved last time, so scanning and handover still work after a
   * cold start in the kit room. True if there was a copy to show.
   */
  const fallBackToSaved = useCallback(() => {
    const saved = scans ? readLenderSnapshot(localStorage) : null;
    if (!saved) return false;
    setItems((now) => (now.length ? now : saved.equipment));
    setRequests((now) => (now.length ? now : saved.requests));
    return true;
  }, [scans]);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [eqRes, reqRes] = await Promise.all([
        fetchWithin("/api/equipment", { signal }, LOAD_MS),
        fetchWithin("/api/equipment/requests", { signal }, LOAD_MS),
      ]);
      const [eqData, reqData] = await Promise.all([
        eqRes.ok ? eqRes.json() : null,
        reqRes.ok ? reqRes.json() : null,
      ]);
      if (signal?.aborted) return;
      if (eqData) setItems(eqData.equipment ?? []);
      if (reqData) setRequests(reqData.requests ?? []);
      if (eqData && reqData) {
        writeCache<EquipmentCache>(EQUIPMENT_CACHE_KEY, { items: eqData.equipment ?? [], requests: reqData.requests ?? [] });
        if (scans) {
          // Keep the page and what it needs on the phone, for scanning with no signal.
          storeLenderSnapshot(localStorage, eqData.equipment ?? [], reqData.requests ?? []);
          keepPageOffline({ name: "Kit scanner", when: "Equipment · scans work offline", expires: Date.now() + LENDER_KEEP_MS });
        }
      }
      if (!eqRes.ok || !reqRes.ok) setMsg({ type: "error", text: "Couldn't load all of the equipment. Pull down to try again." });
    } catch (err) {
      if (signal?.aborted) return;
      // No signal: a lender carries on from the saved copy, and the scan bar says so.
      if (!(looksOffline(navigator.onLine, err) && fallBackToSaved())) setMsg({ type: "error", text: NETWORK_ERROR });
    } finally {
      if (!signal?.aborted) {
        setToday(localToday());
        setLoaded(true);
      }
    }
  }, [scans, fallBackToSaved]);

  /**
   * Problem reports: every open one for a principal, your own for a borrower.
   * Kept apart from load() so a failure here (or the table not existing yet)
   * never stops the rest of the page.
   */
  const loadReports = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/equipment/reports", { signal, cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { reports?: ConditionReport[] };
      if (!signal?.aborted) setReports(data.reports ?? []);
    } catch {
      // Offline or aborted: keep what's shown.
    }
  }, []);

  /** Tagged kit in this member's hands, including anything passed to them. */
  const loadHeld = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/equipment/items/held", { signal, cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { items?: HeldItem[] };
      if (!signal?.aborted) setHeld(data.items ?? []);
    } catch {
      // Offline or aborted: keep what's shown.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() =>
      Promise.all([load(controller.signal), loadReports(controller.signal), loadHeld(controller.signal)]),
    );
    return () => controller.abort();
  }, [load, loadReports, loadHeld]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("item");
    if (!id) return;
    const t = setTimeout(() => {
      setLinkItem(id);
      if (!scans) setMemberScan({ itemId: id });
    }, 0);
    return () => clearTimeout(t);
  }, [scans]);

  useAppRefresh(() => {
    void load();
    void loadReports();
    void loadHeld();
  });

  useEffect(() => {
    if (!isPrincipal) return;
    fetch("/api/equipment/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setSheetsUrl(d.webhookUrl || "");
        setSheetsId(d.sheetId || "");
        setSheetsConfigured(Boolean(d.configured));
      })
      .catch(() => {});
  }, [isPrincipal]);

  // Confirmations clear themselves; errors wait to be read and dismissed.
  useEffect(() => {
    if (msg?.type !== "success") return;
    const timer = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [msg]);

  /** Send a JSON request, reporting failure in the toast. Resolves to the body, or null if it failed. */
  async function send(url: string, method: string, body: unknown, failure: string) {
    setMsg(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "error", text: data.error || failure });
        return null;
      }
      return data;
    } catch {
      setMsg({ type: "error", text: NETWORK_ERROR });
      return null;
    }
  }

  async function submitBorrow(event: FormEvent) {
    event.preventDefault();
    if (!borrow) return;
    setBusy(true);
    const data = await send(
      "/api/equipment/requests",
      "POST",
      {
        equipmentId: borrow.item.id,
        quantity: borrow.quantity,
        startDate: borrow.start,
        endDate: borrow.end,
        purpose: borrow.purpose,
        eventSuuId: borrow.eventSuuId || undefined,
        availability: borrow.availability,
      },
      "Couldn't send the request",
    );
    setBusy(false);
    if (!data) return;
    setMsg({ type: "success", text: `Asked for ${borrow.item.name}. The committee will pick one of your times.` });
    setBorrow(null);
    selectTab("my_requests");
    void load();
  }

  async function updateStatus(
    request: EquipmentRequest,
    status: EquipmentRequestStatus,
    notes?: string,
    extra: Record<string, unknown> = {},
  ) {
    setBusy(true);
    const data = await send(`/api/equipment/requests/${request.id}`, "PATCH", { status, notes, ...extra }, "Couldn't update the request");
    setBusy(false);
    if (!data) return;
    const name = request.equipment?.name ?? "Kit";
    const text =
      status === "booked"
        ? `Pickup booked for ${name}. They've been told.`
        : status === "approved"
        ? `${name} handed over`
        : status === "returned"
          ? `${name} checked back in`
          : status === "rejected"
            ? "Request declined"
            : "Request cancelled";
    setMsg({ type: "success", text });
    setDeclining(null);
    setDeclineNotes("");
    setConfirmReturn(null);
    setBooking(null);
    void load();
  }

  function openBooking(request: EquipmentRequest) {
    setBooking({
      request,
      at: request.pickup_at ? toLocalInput(request.pickup_at) : nextHalfHour(),
      location: request.pickup_location ?? "",
      with: request.pickup_with ?? null,
      slot: request.pickup_at && request.availability?.includes(request.pickup_at) ? request.pickup_at : null,
    });
  }

  function submitBooking(event: FormEvent) {
    event.preventDefault();
    if (!booking) return;
    void updateStatus(booking.request, "booked", undefined, {
      pickupAt: booking.at,
      pickupLocation: booking.location.trim() || undefined,
      pickupWithId: booking.with?.id,
    });
  }

  /** Mark a loan returned, asking first if tagged items are still out on it. */
  function checkIn(request: EquipmentRequest) {
    if (request.items?.length) setConfirmReturn(request);
    else void updateStatus(request, "returned");
  }

  function openReport(request: EquipmentRequest) {
    setReporting({ request, severity: "", description: "", itemId: "", items: null });
    fetch(`/api/equipment/requests/${request.id}/items`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((body: { items?: LoanItemOption[] }) =>
        setReporting((draft) => (draft?.request.id === request.id ? { ...draft, items: body.items ?? [] } : draft)),
      )
      .catch(() => setReporting((draft) => (draft?.request.id === request.id ? { ...draft, items: [] } : draft)));
  }

  async function submitReport(event: FormEvent) {
    event.preventDefault();
    if (!reporting || !reporting.severity || !reporting.description.trim()) return;
    setBusy(true);
    const data = await send(
      "/api/equipment/reports",
      "POST",
      {
        requestId: reporting.request.id,
        severity: reporting.severity,
        description: reporting.description.trim(),
        itemId: reporting.itemId || undefined,
      },
      "Couldn't send the report",
    );
    setBusy(false);
    if (!data) return;
    setMsg({ type: "success", text: "Reported. A principal will take a look." });
    setReporting(null);
    void loadReports();
  }

  async function saveItem(event: FormEvent) {
    event.preventDefault();
    if (!itemDraft || !itemDraft.name.trim()) return;
    setBusy(true);
    const data = await send(
      "/api/equipment",
      "POST",
      {
        id: itemDraft.id,
        name: itemDraft.name.trim(),
        category: itemDraft.category,
        description: itemDraft.description.trim() || undefined,
        totalQuantity: itemDraft.total,
        availableQuantity: Math.min(itemDraft.available, itemDraft.total),
        condition: itemDraft.condition,
        // A restriction set some other way is left alone.
        ...(itemDraft.restriction === "custom" ? {} : { restrictedTo: RESTRICTION_PRESETS[itemDraft.restriction] }),
        selfServe: itemDraft.selfServe,
      },
      itemDraft.id ? "Couldn't save the changes" : "Couldn't add the item",
    );
    setBusy(false);
    if (!data) return;
    setMsg({ type: "success", text: itemDraft.id ? `Saved ${itemDraft.name.trim()}` : `Added ${itemDraft.name.trim()}` });
    setItemDraft(null);
    void load();
  }

  async function deleteItem() {
    if (!deleting) return;
    setBusy(true);
    const data = await send("/api/equipment", "DELETE", { id: deleting.id }, "Couldn't delete the item");
    setBusy(false);
    if (!data) return;
    setMsg({ type: "success", text: `Removed ${deleting.name}` });
    setDeleting(null);
    void load();
  }

  async function syncSheets(direction: "push" | "pull") {
    setSyncing(direction);
    const data = await send(
      "/api/equipment/sync-sheets",
      "POST",
      { direction },
      direction === "pull" ? "Couldn't import from Google Sheets" : "Couldn't push to Google Sheets",
    );
    setSyncing(null);
    if (!data) return;
    if (direction === "pull") {
      setMsg({ type: "success", text: data.message || `Imported ${data.importedCount} items from Google Sheets` });
      void load();
    } else if (data.webhookDelivered) {
      setMsg({ type: "success", text: data.message || `Pushed ${data.equipmentCount} items to Google Sheets` });
    } else {
      setMsg({
        type: "error",
        text: data.message || "The sheet didn't accept the push. Check the webhook URL and that the script is deployed.",
      });
    }
  }

  async function saveSheetsSettings(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const data = await send(
      "/api/equipment/settings",
      "POST",
      { webhookUrl: sheetsUrl, sheetId: sheetsId },
      "Couldn't save the Google Sheets settings",
    );
    setBusy(false);
    if (!data) return;
    setSheetsConfigured(Boolean(sheetsUrl.trim()));
    setShowSheets(false);
    setMsg({ type: "success", text: "Google Sheets connected" });
  }

  function openBorrow(item: Equipment) {
    const start = localToday();
    setBorrow({ item, quantity: 1, start, end: start, purpose: "", eventSuuId: "", availability: [] });
    if (walks === null) {
      setWalks([]);
      fetch("/api/events")
        .then((res) => res.json())
        .then((body: { events?: SUEvent[] }) =>
          setWalks(
            (body.events ?? [])
              .filter((e) => e.suu_event_id && e.starts_at && e.status !== "cancelled")
              .filter((e) => ["hike", "walk", "trip"].includes(eventDetails(e).kind))
              .map((e) => ({
                suuId: e.suu_event_id!,
                name: eventDetails(e).name,
                start: londonDay(e.starts_at!),
                end: londonDay(e.ends_at ?? e.starts_at!),
              })),
          ),
        )
        .catch(() => undefined);
    }
  }

  function pickWalk(suuId: string) {
    if (!borrow) return;
    const walk = walks?.find((w) => w.suuId === suuId);
    if (!walk) return setBorrow({ ...borrow, eventSuuId: "" });
    setBorrow({
      ...borrow,
      eventSuuId: suuId,
      start: walk.start < today ? today : walk.start,
      end: walk.end < today ? today : walk.end,
      purpose: borrow.purpose || walk.name,
    });
  }

  const pending = useMemo(() => requests.filter((r) => r.status === "pending"), [requests]);
  const booked = useMemo(() => requests.filter((r) => r.status === "booked"), [requests]);
  const onLoan = useMemo(() => requests.filter((r) => r.status === "approved"), [requests]);
  const mine = useMemo(() => requests.filter((r) => r.member_id === memberId), [requests, memberId]);

  const categories = useMemo(() => Array.from(new Set(items.map((i) => i.category))).sort(), [items]);

  const query = search.trim().toLowerCase();
  const searched = useMemo(
    () =>
      items.filter(
        (item) =>
          (category === "all" || item.category === category) &&
          (!query ||
            item.name.toLowerCase().includes(query) ||
            item.category.toLowerCase().includes(query) ||
            (item.description?.toLowerCase().includes(query) ?? false)),
      ),
    [items, category, query],
  );
  const stockTest = STOCK_FILTERS.find((f) => f.value === stock)!.test;
  const visibleItems = searched.filter(stockTest);

  const requestCounts = useMemo(() => {
    const counts = { all: requests.length } as Record<RequestFilter, number>;
    for (const { value } of REQUEST_FILTERS) if (value !== "all") counts[value] = requests.filter((r) => r.status === value).length;
    return counts;
  }, [requests]);
  const visibleRequests = requestFilter === "all" ? requests : requests.filter((r) => r.status === requestFilter);

  if (!loaded) {
    return (
      <div className="kit-page" aria-busy="true">
        <p className="sr-only" role="status">Loading equipment…</p>
        <ul className="skeleton-list" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i}>
              <span className="skeleton-lines">
                <span className="skeleton" />
                <span className="skeleton" />
              </span>
              <span className="skeleton skeleton-trailing" />
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // Kit handlers work the requests: book pickups, hand over, take back.
  // Principals also keep the inventory and see problem reports; they don't borrow.
  const waiting = pending.length + (isPrincipal ? reports.length : 0);
  const tabs: { value: Tab; label: string; count?: number; alert?: boolean }[] = [
    isPrincipal
      ? { value: "catalog", label: "Inventory", count: items.length }
      : { value: "catalog", label: "Available", count: items.filter((i) => i.available_quantity > 0).length },
    ...(scans
      ? [
          { value: "requests" as const, label: "Requests", count: waiting + booked.length, alert: waiting > 0 },
          { value: "active_loans" as const, label: "On loan", count: onLoan.length },
        ]
      : []),
    ...(!isPrincipal ? [{ value: "my_requests" as const, label: "Mine", count: mine.length + held.length }] : []),
  ];

  return (
    <KitLenderProvider
      enabled={scans}
      selfId={memberId}
      canDelete={isPrincipal}
      equipment={items}
      requests={requests}
      // Resolving problem reports is a principal's; anyone else's list is their own reports.
      reports={isPrincipal ? reports : NO_REPORTS}
      onReportsChanged={loadReports}
      onChanged={load}
    >
    <div className="kit-page">
      <KitScanBar />
      {scans && <ItemLinkOpener itemId={linkItem} />}
      {!scans && (
        <div className="kit-scan-bar">
          <div className="kit-scan-bar-actions">
            <button type="button" className="kit-btn" onClick={() => setMemberScan({ itemId: null })}>
              <Nfc size={16} aria-hidden="true" />
              Scan kit
            </button>
          </div>
        </div>
      )}
      <div className="portal-subnav kit-tabs" role="tablist" aria-label="Equipment">
        {tabs.map(({ value, label, count, alert }) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? "active" : ""}
            onClick={() => selectTab(value)}
          >
            {label}
            {count ? <span className={`kit-count${alert ? " is-alert" : ""}`}>{count}</span> : null}
          </button>
        ))}
      </div>

      {tab === "catalog" && (
        <section aria-label={isPrincipal ? "Inventory" : "Available equipment"}>
          <div className="kit-toolbar">
            <label className="roster-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                inputMode="search"
                autoComplete="off"
                placeholder="Search kit"
                aria-label="Search equipment"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} aria-label="Clear search">
                  <X size={15} />
                </button>
              )}
            </label>
            {isPrincipal && (
              <>
                <button
                  type="button"
                  className="kit-icon-btn"
                  onClick={() => setShowSheets(true)}
                  aria-label={sheetsConfigured ? "Google Sheets sync" : "Google Sheets sync (not set up)"}
                  title="Google Sheets sync"
                >
                  <FileSpreadsheet size={18} aria-hidden="true" />
                  {!sheetsConfigured && <span className="kit-dot" aria-hidden="true" />}
                </button>
                <button type="button" className="kit-btn primary" onClick={() => setItemDraft(BLANK_ITEM)}>
                  <Plus size={16} aria-hidden="true" />
                  Add
                </button>
              </>
            )}
          </div>

          {items.length > 0 && (
          <div className="roster-filters kit-filters" role="group" aria-label="Filter equipment">
            {categories.length > 1 && (
              <select
                className={`kit-chip-select${category !== "all" ? " active" : ""}`}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Category"
              >
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}
            {STOCK_FILTERS.map(({ value, label, test }) => {
              const count = searched.filter(test).length;
              // A filter that would show nothing is noise, unless it is the one selected.
              if (value !== "all" && count === 0 && stock !== value) return null;
              return (
                <button
                  key={value}
                  type="button"
                  className={stock === value ? "active" : ""}
                  aria-pressed={stock === value}
                  onClick={() => setStock(value)}
                >
                  {label}
                  <span className="roster-filter-count">{count}</span>
                </button>
              );
            })}
          </div>
          )}

          {visibleItems.length === 0 ? (
            <Empty icon={<Package size={28} aria-hidden="true" />}>
              {items.length === 0
                ? isPrincipal
                  ? "Nothing in the inventory yet. Add the first item, or pull it in from Google Sheets."
                  : "The principals haven't listed any kit yet."
                : "No kit matches. Try another search or filter."}
            </Empty>
          ) : (
            <ul className="kit-list">
              {visibleItems.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  isPrincipal={isPrincipal}
                  onBorrow={canBorrow ? () => openBorrow(item) : undefined}
                  mayBorrow={mayHold(item.restricted_to, memberRole)}
                  onEdit={() =>
                    setItemDraft({
                      id: item.id,
                      name: item.name,
                      category: item.category,
                      description: item.description ?? "",
                      total: item.total_quantity,
                      available: item.available_quantity,
                      condition: item.condition,
                      restriction: restrictionPreset(item.restricted_to),
                      selfServe: Boolean(item.self_serve),
                    })
                  }
                />
              ))}
            </ul>
          )}
          {scans && <TaggedItemsList />}
        </section>
      )}

      {tab === "requests" && scans && (
        <section aria-label="Requests">
          {isPrincipal && reports.length > 0 && (
            <section className="kit-reports" aria-labelledby="kit-reports-title">
              <p id="kit-reports-title" className="event-section-title">
                Problems reported <span className="kit-count is-alert">{reports.length}</span>
              </p>
              <ul className="kit-list">
                {reports.map((report) => (
                  <li key={report.id} className="kit-request">
                    <ReportSummary report={report} />
                    <div className="kit-request-actions">
                      <button type="button" className="kit-btn" onClick={() => setResolvingReport(report)}>
                        Resolve
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="roster-filters kit-filters" role="group" aria-label="Filter requests">
            {REQUEST_FILTERS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={requestFilter === value ? "active" : ""}
                aria-pressed={requestFilter === value}
                onClick={() => setRequestFilter(value)}
              >
                {label}
                <span className="roster-filter-count">{requestCounts[value]}</span>
              </button>
            ))}
          </div>
          {visibleRequests.length === 0 ? (
            <Empty icon={<CheckCircle2 size={28} aria-hidden="true" />}>
              {requestFilter === "pending"
                ? "Nothing waiting for a pickup to be booked."
                : requestFilter === "booked"
                  ? "No pickups booked."
                  : "No requests here."}
            </Empty>
          ) : (
            <ul className="kit-list">
              {visibleRequests.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  view="committee"
                  today={today}
                  actions={
                    request.status === "pending" ? (
                      <>
                        <button type="button" className="kit-btn" disabled={busy} onClick={() => setDeclining(request)}>
                          Decline
                        </button>
                        <button type="button" className="kit-btn primary" disabled={busy} onClick={() => openBooking(request)}>
                          Book pickup
                        </button>
                      </>
                    ) : request.status === "booked" ? (
                      <>
                        <button type="button" className="kit-btn" disabled={busy} onClick={() => openBooking(request)}>
                          Move
                        </button>
                        <button
                          type="button"
                          className="kit-btn"
                          disabled={busy}
                          title="For kit without tags. Tagged kit: they scan each item to take it."
                          onClick={() => updateStatus(request, "approved")}
                        >
                          Handed over
                        </button>
                        <button type="button" className="kit-btn danger-text" disabled={busy} onClick={() => setDeclining(request)}>
                          Cancel
                        </button>
                      </>
                    ) : request.status === "approved" ? (
                      <>
                        <button type="button" className="kit-btn" disabled={busy} onClick={() => checkIn(request)}>
                          Check in
                        </button>
                      </>
                    ) : null
                  }
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "active_loans" && scans && (
        <section aria-label="On loan">
          {onLoan.length === 0 ? (
            <Empty icon={<CheckCircle2 size={28} aria-hidden="true" />}>Nothing is out. All the kit is in the locker.</Empty>
          ) : (
            <ul className="kit-list">
              {[...onLoan]
                .sort((a, b) => a.end_date.localeCompare(b.end_date))
                .map((loan) => (
                  <RequestRow
                    key={loan.id}
                    request={loan}
                    view="committee"
                    today={today}
                    actions={
                      <>
                        <button type="button" className="kit-btn" disabled={busy} onClick={() => checkIn(loan)}>
                          Check in
                        </button>
                      </>
                    }
                  />
                ))}
            </ul>
          )}
        </section>
      )}

      {tab === "my_requests" && (
        <section aria-label="Your requests">
          {held.length > 0 && (
            <section className="kit-held" aria-labelledby="kit-held-title">
              <p id="kit-held-title" className="event-section-title">
                With you now
              </p>
              <ul className="kit-list">
                {held.map((item) => (
                  <li key={item.id} className="kit-item">
                    <button type="button" className="kit-item-main" onClick={() => setMemberScan({ itemId: item.id })}>
                      <span className="kit-item-name">
                        <span className="kit-asset">{item.asset_code}</span>
                        {item.label ? ` · ${item.label}` : ""}
                      </span>
                      <span className="kit-item-meta">
                        {item.equipment_name}
                        {item.loan?.borrower ? ` · on ${item.loan.borrower}'s loan` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {mine.length === 0 && held.length > 0 ? null : mine.length === 0 ? (
            <Empty icon={<Package size={28} aria-hidden="true" />}>
              You haven&apos;t asked to borrow anything yet.
              <button type="button" className="kit-btn" onClick={() => selectTab("catalog")}>
                Browse kit
              </button>
            </Empty>
          ) : (
            <ul className="kit-list">
              {mine.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  view="mine"
                  today={today}
                  actions={
                    request.status === "pending" || request.status === "booked" ? (
                      <button
                        type="button"
                        className="kit-btn danger-text"
                        disabled={busy}
                        onClick={() => updateStatus(request, "cancelled")}
                      >
                        Cancel request
                      </button>
                    ) : canReportOn(request) ? (
                      <button type="button" className="kit-btn" disabled={busy} onClick={() => openReport(request)}>
                        Report a problem
                      </button>
                    ) : null
                  }
                >
                  {reports
                    .filter((r) => r.request_id === request.id)
                    .map((r) => (
                      <p key={r.id} className="kit-report-mine">
                        <span className={`kit-tag is-${r.status === "open" ? r.severity : "resolved"}`}>
                          {r.status === "open" ? SEVERITY_LABELS[r.severity] : "Resolved"}
                        </span>{" "}
                        {r.item ? `${r.item.asset_code}: ` : ""}
                        {r.description}
                        {r.resolution_note ? <span className="kit-report-reply">{r.resolution_note}</span> : null}
                      </p>
                    ))}
                </RequestRow>
              ))}
            </ul>
          )}
        </section>
      )}

      {msg && (
        <div className={`kit-toast is-${msg.type}`} role={msg.type === "error" ? "alert" : "status"}>
          {msg.type === "success" ? <CheckCircle2 size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
          <span>{msg.text}</span>
          <button type="button" onClick={() => setMsg(null)} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}

      {borrow && (
        <Sheet onClose={() => setBorrow(null)} labelledBy="borrow-sheet">
          <h3 id="borrow-sheet">Book {borrow.item.name}</h3>
          <p>
            Mark when you could collect it over the next two weeks. Every committee member is told, and one of them picks a
            15-minute slot to meet you. You scan the kit to take it then.
          </p>
          <form className="kit-form" onSubmit={submitBorrow}>
            {borrow.item.available_quantity > 1 && (
              <Field label={`How many (up to ${borrow.item.available_quantity})`}>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={borrow.item.available_quantity}
                  value={borrow.quantity}
                  onChange={(e) => setBorrow({ ...borrow, quantity: parseInt(e.target.value) || 1 })}
                  required
                />
              </Field>
            )}
            {walks?.length ? (
              <Field label="For a walk (optional)">
                <select value={borrow.eventSuuId} onChange={(e) => pickWalk(e.target.value)}>
                  <option value="">Not for a club walk</option>
                  {walks.map((w) => (
                    <option key={w.suuId} value={w.suuId}>
                      {w.name} · {formatRange(w.start, w.end)}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <div className="kit-form-row">
              <Field label="From">
                <input
                  type="date"
                  min={today}
                  value={borrow.start}
                  onChange={(e) =>
                    setBorrow({ ...borrow, start: e.target.value, end: borrow.end < e.target.value ? e.target.value : borrow.end })
                  }
                  required
                />
              </Field>
              <Field label="Back by">
                <input
                  type="date"
                  min={borrow.start}
                  value={borrow.end}
                  onChange={(e) => setBorrow({ ...borrow, end: e.target.value })}
                  required
                />
              </Field>
            </div>
            <Field label="What's it for?">
              <textarea
                rows={2}
                placeholder="e.g. Snowdon weekend, 2 nights camping"
                value={borrow.purpose}
                onChange={(e) => setBorrow({ ...borrow, purpose: e.target.value })}
                required
              />
            </Field>
            <FieldGroup label="When could you collect it?">
              <AvailabilityGrid mode="mark" value={borrow.availability} onChange={(availability) => setBorrow({ ...borrow, availability })} />
            </FieldGroup>
            <div className="modal-actions">
              <button type="button" className="kit-btn" onClick={() => setBorrow(null)}>
                Cancel
              </button>
              <button type="submit" className="kit-btn primary" disabled={busy || borrow.availability.length === 0}>
                {busy ? "Sending…" : "Send request"}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {itemDraft && (
        <Sheet onClose={() => setItemDraft(null)} labelledBy="item-sheet">
          <h3 id="item-sheet">{itemDraft.id ? "Edit item" : "Add item"}</h3>
          <form className="kit-form" onSubmit={saveItem}>
            <Field label="Name">
              <input
                type="text"
                placeholder="e.g. MSR Hubba Hubba 2-person tent"
                value={itemDraft.name}
                onChange={(e) => setItemDraft({ ...itemDraft, name: e.target.value })}
                required
              />
            </Field>
            <div className="kit-form-row is-wide-first">
              <Field label="Category">
                <select value={itemDraft.category} onChange={(e) => setItemDraft({ ...itemDraft, category: e.target.value })}>
                  {(CATEGORIES.includes(itemDraft.category) ? CATEGORIES : [itemDraft.category, ...CATEGORIES]).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Condition">
                <select
                  value={itemDraft.condition}
                  onChange={(e) => setItemDraft({ ...itemDraft, condition: e.target.value as EquipmentCondition })}
                >
                  {(Object.keys(CONDITION_LABELS) as EquipmentCondition[]).map((c) => (
                    <option key={c} value={c}>{CONDITION_LABELS[c]}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Who can take it out">
              <select
                value={itemDraft.restriction}
                onChange={(e) => setItemDraft({ ...itemDraft, restriction: e.target.value as ItemDraft["restriction"] })}
              >
                {(Object.keys(RESTRICTION_PRESET_LABELS) as RestrictionPreset[]).map((r) => (
                  <option key={r} value={r}>
                    {RESTRICTION_PRESET_LABELS[r]}
                  </option>
                ))}
                {itemDraft.restriction === "custom" && <option value="custom">As set now</option>}
              </select>
            </Field>
            <label className="kit-check">
              <input
                type="checkbox"
                checked={itemDraft.selfServe}
                onChange={(e) => setItemDraft({ ...itemDraft, selfServe: e.target.checked })}
              />
              <span>
                Grab and go: walk leaders scan it to take it, and pass it between themselves. No booking. For radios and
                first-aid kits.
              </span>
            </label>
            {/drone/i.test(itemDraft.name) && (
              <p className="kit-field-hint">Drones are always principals only, whatever is chosen here.</p>
            )}
            <Field label="Notes">
              <input
                type="text"
                placeholder="Size, capacity, what's in the bag"
                value={itemDraft.description}
                onChange={(e) => setItemDraft({ ...itemDraft, description: e.target.value })}
              />
            </Field>
            <div className="kit-form-row">
              <Field label="Total owned">
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={itemDraft.total}
                  onChange={(e) => {
                    const total = parseInt(e.target.value) || 1;
                    setItemDraft({ ...itemDraft, total, available: Math.min(itemDraft.available, total) });
                  }}
                  required
                />
              </Field>
              <Field label="In the locker">
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={itemDraft.total}
                  value={itemDraft.available}
                  onChange={(e) => setItemDraft({ ...itemDraft, available: parseInt(e.target.value) || 0 })}
                  required
                />
              </Field>
            </div>
            {itemDraft.id && (
              <button
                type="button"
                className="kit-btn danger-text kit-delete-link"
                onClick={() => {
                  const item = items.find((i) => i.id === itemDraft.id);
                  setItemDraft(null);
                  if (item) setDeleting(item);
                }}
              >
                Delete this item…
              </button>
            )}
            <div className="modal-actions">
              <button type="button" className="kit-btn" onClick={() => setItemDraft(null)}>
                Cancel
              </button>
              <button type="submit" className="kit-btn primary" disabled={busy}>
                {busy ? "Saving…" : itemDraft.id ? "Save" : "Add item"}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {deleting && (
        <Sheet onClose={() => setDeleting(null)} labelledBy="delete-sheet">
          <h3 id="delete-sheet">Delete {deleting.name}?</h3>
          <p>It comes off the inventory for good. This can&apos;t be undone.</p>
          <div className="modal-actions">
            <button type="button" className="kit-btn" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button type="button" className="kit-btn danger" onClick={deleteItem} disabled={busy}>
              {busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </Sheet>
      )}

      {declining && (
        <Sheet onClose={() => setDeclining(null)} labelledBy="decline-sheet">
          <h3 id="decline-sheet">Decline request</h3>
          <p>
            {declining.member?.full_name ?? "The member"} asked for {declining.quantity}× {declining.equipment?.name ?? "kit"}.
            Say why, so they know what to do instead.
          </p>
          <form
            className="kit-form"
            onSubmit={(e) => {
              e.preventDefault();
              void updateStatus(declining, "rejected", declineNotes);
            }}
          >
            <Field label="Reason (optional)">
              <textarea
                rows={3}
                placeholder="e.g. Reserved for the Lake District trip that weekend"
                value={declineNotes}
                onChange={(e) => setDeclineNotes(e.target.value)}
              />
            </Field>
            <div className="modal-actions">
              <button type="button" className="kit-btn" onClick={() => setDeclining(null)}>
                Cancel
              </button>
              <button type="submit" className="kit-btn danger" disabled={busy}>
                Decline
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {confirmReturn && (
        <Sheet onClose={() => setConfirmReturn(null)} labelledBy="return-sheet">
          <h3 id="return-sheet">Tagged kit still out</h3>
          <p>
            {confirmReturn.items!.length === 1
              ? "1 tagged item is still out on this loan"
              : `${confirmReturn.items!.length} tagged items are still out on this loan`}{" "}
            ({confirmReturn.items!.map((i) => i.asset_code).join(", ")}). Mark it returned anyway?
          </p>
          <div className="modal-actions">
            <button type="button" className="kit-btn" onClick={() => setConfirmReturn(null)}>
              Cancel
            </button>
            <button type="button" className="kit-btn primary" disabled={busy} onClick={() => updateStatus(confirmReturn, "returned")}>
              {busy ? "Saving…" : "Mark returned"}
            </button>
          </div>
        </Sheet>
      )}

      {booking && (
        <Sheet onClose={() => setBooking(null)} labelledBy="booking-sheet">
          <h3 id="booking-sheet">{booking.request.status === "booked" ? "Move the pickup" : "Book a pickup"}</h3>
          <p>
            {booking.request.member?.full_name ?? "The member"} asked for {booking.request.quantity}×{" "}
            {booking.request.equipment?.name ?? "kit"}, {formatRange(booking.request.start_date, booking.request.end_date)}. Pick
            one of their times and say where; they&apos;re told straight away, and scan the kit to take it when you meet.
          </p>
          <form className="kit-form" onSubmit={submitBooking}>
            {booking.request.availability?.length ? (
              <FieldGroup label="When they're free">
                <AvailabilityGrid
                  mode="pick"
                  available={openAvailability(booking.request.availability)}
                  value={booking.slot}
                  onChange={(slot) => setBooking({ ...booking, slot, at: toLocalInput(slot) })}
                />
              </FieldGroup>
            ) : null}
            <div className="kit-form-row">
              <Field label={booking.request.availability?.length ? "Or another time" : "When"}>
                <input
                  type="datetime-local"
                  value={booking.at}
                  step={300}
                  onChange={(e) => setBooking({ ...booking, at: e.target.value, slot: null })}
                  required
                />
              </Field>
              <Field label="Where (optional)">
                <input
                  type="text"
                  maxLength={200}
                  placeholder="e.g. Main quad, by the portico"
                  value={booking.location}
                  onChange={(e) => setBooking({ ...booking, location: e.target.value })}
                />
              </Field>
            </div>
            <MemberPicker
              label="Who they're meeting (leave blank for you)"
              value={booking.with}
              onChange={(m) => setBooking({ ...booking, with: m })}
            />
            <div className="modal-actions">
              <button type="button" className="kit-btn" onClick={() => setBooking(null)}>
                Cancel
              </button>
              <button type="submit" className="kit-btn primary" disabled={busy || !booking.at}>
                {busy ? "Saving…" : booking.request.status === "booked" ? "Move pickup" : "Book pickup"}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {memberScan && (
        <Sheet onClose={() => setMemberScan(null)} labelledBy="member-scan-title">
          <MemberScan itemId={memberScan.itemId} onClaimed={() => void loadHeld()} />
          <div className="modal-actions">
            <button type="button" className="kit-btn" onClick={() => setMemberScan(null)}>
              Done
            </button>
          </div>
        </Sheet>
      )}

      {reporting && (
        <Sheet onClose={() => setReporting(null)} labelledBy="report-sheet">
          <h3 id="report-sheet">Report a problem</h3>
          <p>
            With {reporting.request.quantity > 1 ? `${reporting.request.quantity}× ` : ""}
            {reporting.request.equipment?.name ?? "this kit"}. A principal will see it and sort it out.
          </p>
          <form className="kit-form" onSubmit={submitReport}>
            <Field label="What's wrong?">
              <textarea
                rows={3}
                maxLength={MAX_DESCRIPTION}
                placeholder="e.g. One pole section is bent and the fly has a small tear"
                value={reporting.description}
                onChange={(e) => setReporting({ ...reporting, description: e.target.value })}
                required
              />
            </Field>
            <div className="kit-field">
              <span id="report-severity">How bad is it?</span>
              <div className="roster-filters kit-filters kit-choice" role="radiogroup" aria-labelledby="report-severity">
                {REPORT_SEVERITIES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={reporting.severity === s}
                    className={reporting.severity === s ? "active" : ""}
                    onClick={() => setReporting({ ...reporting, severity: s })}
                  >
                    {SEVERITY_LABELS[s]}
                  </button>
                ))}
              </div>
            </div>
            {reporting.items && reporting.items.length > 0 && (
              <Field label="Which item (optional)">
                <select value={reporting.itemId} onChange={(e) => setReporting({ ...reporting, itemId: e.target.value })}>
                  <option value="">Not sure, or all of them</option>
                  {reporting.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.asset_code}
                      {i.label ? ` · ${i.label}` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="modal-actions">
              <button type="button" className="kit-btn" onClick={() => setReporting(null)}>
                Cancel
              </button>
              <button
                type="submit"
                className="kit-btn primary"
                disabled={busy || !reporting.severity || !reporting.description.trim()}
              >
                {busy ? "Sending…" : "Send report"}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {resolvingReport && (
        <Sheet onClose={() => setResolvingReport(null)} labelledBy="resolve-sheet">
          <h3 id="resolve-sheet">Resolve report</h3>
          <ReportSummary report={resolvingReport} />
          <ResolveReportForm
            report={resolvingReport}
            onCancel={() => setResolvingReport(null)}
            onResolved={() => {
              setResolvingReport(null);
              setMsg({ type: "success", text: "Report resolved" });
              void loadReports();
            }}
          />
        </Sheet>
      )}

      {showSheets && (
        <Sheet onClose={() => setShowSheets(false)} labelledBy="sheets-sheet">
          <h3 id="sheets-sheet">Google Sheets</h3>
          <p className={`kit-sheets-status${sheetsConfigured ? " is-on" : ""}`}>
            <span className="kit-status-dot" aria-hidden="true" />
            {sheetsConfigured ? "Connected" : "Not connected yet"}
          </p>
          <div className="kit-sheets-actions">
            <button
              type="button"
              className="kit-btn"
              disabled={!sheetsConfigured || syncing !== null}
              onClick={() => syncSheets("push")}
            >
              {syncing === "push" && <Loader2 size={15} className="roster-spinner" aria-hidden="true" />}
              Push to sheet
            </button>
            <button
              type="button"
              className="kit-btn"
              disabled={!sheetsConfigured || syncing !== null}
              onClick={() => syncSheets("pull")}
            >
              {syncing === "pull" && <Loader2 size={15} className="roster-spinner" aria-hidden="true" />}
              Pull from sheet
            </button>
          </div>
          <form className="kit-form" onSubmit={saveSheetsSettings}>
            <Field label="Apps Script web app URL">
              <input
                type="url"
                inputMode="url"
                placeholder="https://script.google.com/macros/s/…/exec"
                value={sheetsUrl}
                onChange={(e) => setSheetsUrl(e.target.value)}
                required
              />
            </Field>
            <Field label="Spreadsheet ID or URL (optional)">
              <input type="text" value={sheetsId} onChange={(e) => setSheetsId(e.target.value)} />
            </Field>
            <details className="kit-help">
              <summary>How to set it up</summary>
              <ol>
                <li>
                  Paste <code>google-apps-script/Code.gs</code> into the sheet&apos;s Apps Script editor.
                </li>
                <li>Deploy it as a web app (execute as you, anyone can access) and copy the URL here.</li>
                <li>
                  After editing the script, deploy a new version: Deploy › Manage deployments › Edit › New version.
                </li>
                <li>
                  In the sheet, <strong>UCL Hiking › Apply Club Brand Styling &amp; Formulas</strong> reapplies the styling.
                </li>
              </ol>
            </details>
            <div className="modal-actions">
              <button type="button" className="kit-btn" onClick={() => setShowSheets(false)}>
                Close
              </button>
              <button type="submit" className="kit-btn primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </Sheet>
      )}
    </div>
    </KitLenderProvider>
  );
}

function ItemRow({
  item,
  isPrincipal,
  onBorrow,
  mayBorrow = true,
  onEdit,
}: {
  item: Equipment;
  isPrincipal: boolean;
  /** Absent for a member who scans kit but doesn't borrow it. */
  onBorrow?: () => void;
  /** False for restricted kit this member's role can't take out. */
  mayBorrow?: boolean;
  onEdit: () => void;
}) {
  const restricted = restrictionLabel(item.restricted_to);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const ratio = item.available_quantity / Math.max(1, item.total_quantity);
  const level = item.available_quantity === 0 ? "is-out" : ratio < 0.4 ? "is-low" : "";
  const flagged = item.condition === "fair" || item.condition === "needs_repair";
  const conditionLabel = `Condition: ${CONDITION_LABELS[item.condition]}`;
  // Members tap the row to read the whole description and what the condition
  // grade means; principals tap it to edit, where both are in full.
  const expandable = !isPrincipal && (Boolean(item.description) || flagged);
  const open = expandable && expanded;

  const summary = (
    <>
      <span className="kit-item-name">{item.name}</span>
      <span className="kit-item-meta">
        {item.category}
        {flagged && (
          <span className={`kit-tag is-${item.condition}`} title={CONDITION_HINTS[item.condition]}>
            {conditionLabel}
          </span>
        )}
        {restricted && <span className="kit-tag is-restricted">{restricted}</span>}
        {item.self_serve && <span className="kit-tag">Scan to take</span>}
      </span>
      {item.description && !open && <span className="kit-item-desc">{item.description}</span>}
    </>
  );

  return (
    <li className={`kit-item${open ? " is-open" : ""}`}>
      {isPrincipal ? (
        <button type="button" className="kit-item-main" onClick={onEdit} aria-label={`Edit ${item.name}`}>
          {summary}
        </button>
      ) : expandable ? (
        <div className="kit-item-main is-expandable">
          <button
            type="button"
            className="kit-item-toggle"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setExpanded((v) => !v)}
          >
            {summary}
            <ChevronDown className="kit-item-toggle-icon" size={16} aria-hidden="true" />
          </button>
          <div id={detailsId} className="kit-item-details" hidden={!open}>
            {item.description && <p className="kit-item-desc-full">{item.description}</p>}
            {flagged && (
              <p className="kit-item-condition">
                <strong>{conditionLabel}.</strong> {CONDITION_HINTS[item.condition]}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="kit-item-main">{summary}</div>
      )}
      <span className={`kit-stock ${level}`} aria-label={`${item.available_quantity} of ${item.total_quantity} available`}>
        <strong>{item.available_quantity}</strong>/{item.total_quantity}
      </span>
      {isPrincipal ? (
        <ChevronRight className="kit-item-chevron" size={18} aria-hidden="true" />
      ) : item.self_serve ? (
        <span className="kit-item-hint" title="Walk leaders scan the tag to take it; no booking needed.">
          Walk leaders scan it
        </span>
      ) : onBorrow ? (
        <button
          type="button"
          className="kit-btn primary"
          disabled={item.available_quantity === 0 || !mayBorrow}
          title={mayBorrow ? undefined : `${restricted ?? "Restricted"}: ask a principal if you need it.`}
          onClick={onBorrow}
        >
          Book
        </button>
      ) : null}
    </li>
  );
}

function RequestRow({
  request,
  view,
  today,
  actions,
  children,
}: {
  request: EquipmentRequest;
  view: "committee" | "mine";
  today: string;
  actions: ReactNode;
  /** Extra lines under the request, e.g. problems the borrower reported. */
  children?: ReactNode;
}) {
  const item = request.equipment?.name ?? "Equipment item";
  const overdue = request.status === "approved" && today !== "" && request.end_date < today;
  // A borrower who deleted their account keeps their name on the loan history.
  const borrower = request.member?.full_name || (request.member_id ? "Club member" : request.borrower_name ? `${request.borrower_name} (account deleted)` : "Deleted account");
  const email = request.member?.email ?? request.borrower_email ?? null;

  return (
    <li className="kit-request">
      <div className="kit-request-body">
        <div className="kit-request-head">
          <strong>{view === "committee" ? borrower : item}</strong>
          <span className={`kit-tag is-${overdue ? "overdue" : request.status}`}>
            {overdue ? "Overdue" : STATUS_LABELS[request.status]}
          </span>
        </div>
        <p className="kit-request-meta">
          {view === "committee" ? (
            <>
              {request.quantity}× {item} · {formatRange(request.start_date, request.end_date)}
            </>
          ) : (
            <>
              {request.quantity > 1 ? `${request.quantity}× · ` : ""}
              {formatRange(request.start_date, request.end_date)}
            </>
          )}
        </p>
        {request.status === "booked" && pickupLine(request) && (
          <p className="kit-request-pickup">
            <span className="kit-request-pickup-label">Pickup</span> {pickupLine(request)}
            {view === "mine" && <> · scan each item to take it</>}
          </p>
        )}
        {request.status === "pending" && (() => {
          const free = openAvailability(request.availability);
          if (!request.availability?.length) return null;
          return (
            <p className="kit-request-pickup">
              <span className="kit-request-pickup-label">Free</span>{" "}
              {free.length
                ? `${free.length} × 15 min, from ${slotLabel(free[0])}`
                : "all the times given have passed"}
            </p>
          );
        })()}
        {request.purpose && <p className="kit-request-purpose">{request.purpose}</p>}
        {request.notes && <p className="kit-request-note">{request.notes}</p>}
        {children}
        {view === "committee" && email && (
          <a className="kit-request-email" href={`mailto:${email}`}>
            {email}
          </a>
        )}
      </div>
      {actions ? <div className="kit-request-actions">{actions}</div> : null}
    </li>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="kit-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** A labelled group for a control that isn't one input (a <label> would forward taps to its first button). */
function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kit-field" role="group" aria-label={label}>
      <span>{label}</span>
      {children}
    </div>
  );
}

function Empty({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="events-empty kit-empty">
      {icon}
      <p>{children}</p>
    </div>
  );
}
