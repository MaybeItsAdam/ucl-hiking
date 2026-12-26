import { APP_PAGE_HREFS } from "@/lib/app-pages";

/**
 * The shape of the app's screens, for the phone app: what Android's Back does
 * and which way a screen change should slide.
 *
 * A tab root is a tab's first screen. A sub-view is one of the text tabs inside
 * a tab (EventsSubnav, ClubSubnav, NavigatorSubnav). Everything else is a
 * screen on top of one of those.
 */

const TAB_ROOTS: ReadonlySet<string> = new Set(Object.values(APP_PAGE_HREFS));

const SUB_VIEWS: ReadonlySet<string> = new Set([
  "/portal/events/mine",
  "/portal/events/rota",
  "/portal/events/leaderboard",
  "/portal/events/routes",
  "/portal/events/programme",
  "/portal/club/broadcast",
  "/portal/club/money",
  "/portal/club/handbook",
  "/portal/club/links",
  "/portal/club/incidents",
  "/portal/navigator/photos",
]);

export function normalisePath(path: string): string {
  const bare = path.split(/[?#]/)[0].replace(/\/+$/, "");
  return bare || "/";
}

export const isTabRoot = (path: string) => TAB_ROOTS.has(normalisePath(path));
const isSubView = (path: string) => SUB_VIEWS.has(normalisePath(path));

/** A screen you switch to rather than open on top of another. */
export const isTopScreen = (path: string) => isTabRoot(path) || isSubView(path);

/** The tab a path belongs to, if any. */
export function tabOf(path: string): string | null {
  const p = normalisePath(path);
  return [...TAB_ROOTS].find((root) => p === root || p.startsWith(`${root}/`)) ?? null;
}

/** The screen a path sits on, for when there is no history to go back through. */
export function parentOf(path: string, home: string): string {
  const p = normalisePath(path);
  if (p === "/portal/inbox") return home;
  if (p.startsWith("/portal/")) {
    if (TAB_ROOTS.has(p)) return home;
    let up = p.slice(0, p.lastIndexOf("/"));
    while (up !== "/portal" && !isTopScreen(up) && !/^\/portal\/events\/[^/]+$/.test(up)) up = up.slice(0, up.lastIndexOf("/"));
    return up === "/portal" ? home : up;
  }
  if (p.startsWith("/account/")) return "/account";
  return "/";
}

export type BackStep = { type: "exit" } | { type: "history"; delta: number } | { type: "go"; href: string };

/**
 * What Android's Back does once no sheet or dialog is open.
 *
 * `earlier` is the paths behind this one in history, oldest first, or null when
 * the web view can't list them (then `canGoBack` is all there is to go on).
 * Tabs don't pile up: Back from any tab goes to the first one, and Back from the
 * first one leaves the app.
 */
export function backStep(path: string, earlier: string[] | null, home: string, canGoBack = false): BackStep {
  const p = normalisePath(path);
  const first = normalisePath(home);
  if (p === "/" || p === "/portal" || p === first) return { type: "exit" };

  const past = (earlier ?? []).map(normalisePath);
  /** Back to the nearest place `href` already is in history, or on to it. */
  const to = (href: string): BackStep => {
    const at = past.lastIndexOf(href);
    return at === -1 ? { type: "go", href } : { type: "history", delta: past.length - at };
  };
  if (TAB_ROOTS.has(p)) return to(first);

  // The nearest screen behind that isn't this one (a map's year switch is still the map).
  let at = past.length - 1;
  while (at >= 0 && past[at] === p) at--;
  const previous = at >= 0 ? past[at] : null;

  // Signing out leaves member pages behind the sign-in screen; don't walk back into them.
  if (p.startsWith("/auth/")) return previous === "/" ? { type: "history", delta: past.length - at } : { type: "exit" };

  // Moving between a tab's sub-views isn't a trail to retrace.
  if (SUB_VIEWS.has(p) && previous && SUB_VIEWS.has(previous) && tabOf(previous) === tabOf(p)) return to(tabOf(p) ?? first);

  const usable = previous !== null && previous !== "/portal" && !previous.startsWith("/auth/");
  if (usable) return { type: "history", delta: past.length - at };
  if (earlier === null && canGoBack) return { type: "history", delta: 1 };
  return to(parentOf(p, first));
}

export type ScreenMove = "push" | "pop" | "none";

/**
 * Which way a change of screen slides. Switching tabs, or a tab's sub-views,
 * doesn't slide; opening a screen pushes it on; going back up pops it off.
 */
export function screenMove(from: string, to: string, popped: boolean): ScreenMove {
  const a = normalisePath(from);
  const b = normalisePath(to);
  if (a === b) return "none";
  if (isTopScreen(a) && isTopScreen(b)) return "none";
  if (popped) return "pop";
  if (a.startsWith(`${b}/`)) return "pop";
  if (isTopScreen(b)) return tabOf(a) === tabOf(b) ? "pop" : "none";
  return "push";
}
