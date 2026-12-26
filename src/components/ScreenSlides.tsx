"use client";

import { Component, createRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { isTopScreen, screenMove, type ScreenMove } from "@/lib/appRoutes";
import { usePlatform } from "@/lib/device";
import { holdScroll, rememberScroll, rememberedScroll } from "@/lib/screenScroll";

/**
 * In the phone app, screens slide on and off as native ones do, and a tab or a
 * screen gone back to keeps its scroll position. On the website this is two
 * plain wrappers.
 *
 * The old screen is copied just before React replaces it, so both can move at
 * once, whichever way the change was made: a link, a Back button or a script.
 * Nothing waits on the network: a tap with no signal stays put until the page
 * arrives (experimental.useOffline), then slides.
 */

// Where the last Back (button or gesture) was heading. Listened for from the
// start, as the signed-in frame isn't mounted on every page.
let poppedTo: string | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => (poppedTo = window.location.pathname), true);
}

/** The bars that stick under the compact title bar (globals.css). */
const STICKY = ".portal-subnav, .roster-toolbar, .events-month";

/** A still picture of the screen as it is now, to animate out. */
function takeCopy(screen: HTMLElement): HTMLElement {
  const fullScreen = screen.querySelector(".navigator-reader");
  const rect = screen.getBoundingClientRect();
  // Only the part under the page title or compact bar, which stay where they are.
  const header = fullScreen
    ? 0
    : Math.max(0, ...[".app-titlebar", ".app-page-head"].map((s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? 0));

  const copy = screen.cloneNode(true) as HTMLElement;
  const canvases = screen.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((canvas, i) => canvas.getContext("2d")?.drawImage(canvases[i], 0, 0));
  copy.querySelectorAll("iframe, video, audio, script").forEach((el) => el.remove());
  copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  // A sticky bar sticks to the ghost, not the window, so its offset is counted
  // from the ghost's top. Unchanged, it would drop over the row below.
  const bars = copy.querySelectorAll<HTMLElement>(STICKY);
  screen.querySelectorAll<HTMLElement>(STICKY).forEach((bar, i) => {
    const style = getComputedStyle(bar);
    if (style.position === "sticky") bars[i].style.top = `${parseFloat(style.top) - header}px`;
  });
  copy.style.cssText = `position:absolute;margin:0;left:${rect.left}px;top:${rect.top - header}px;width:${rect.width}px`;

  const ghost = document.createElement("div");
  ghost.className = "screen-ghost";
  ghost.style.top = `${header}px`;
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.append(copy);
  return ghost;
}

function slide(screen: HTMLElement, ghost: HTMLElement, move: Exclude<ScreenMove, "none">, ios: boolean): () => void {
  // A full-screen page is fixed to the window, so it moves itself.
  const incoming = screen.querySelector<HTMLElement>(".navigator-reader") ?? screen;
  const push = move === "push";
  screen.parentElement?.append(ghost);
  document.documentElement.dataset.sliding = move;

  const here = { transform: "translateX(0)", opacity: 1 };
  let frames: { in: Keyframe[]; out: Keyframe[] };
  if (ios) {
    // iPhone: the top screen travels the whole width over one that drifts.
    const off = { transform: "translateX(100vw)" };
    const under = { transform: "translateX(-30vw)" };
    frames = push ? { in: [off, here], out: [here, under] } : { in: [under, here], out: [here, off] };
  } else {
    // Android: a short slide, the old screen fading out before the new one
    // fades in, so their text is never on top of each other.
    const gone = (x: number) => ({ transform: `translateX(${x}px)`, opacity: 0 });
    const side = push ? 48 : -48;
    frames = {
      in: [gone(side), { opacity: 0, offset: 0.3 }, here],
      out: [here, { opacity: 0, offset: 0.3 }, gone(-side)],
    };
  }
  const timing: KeyframeAnimationOptions = ios
    ? { duration: 350, easing: "cubic-bezier(.32,.72,0,1)", fill: "both" }
    : { duration: 300, easing: "cubic-bezier(.2,0,0,1)", fill: "both" };
  const animations = [incoming.animate(frames.in, timing), ghost.animate(frames.out, timing)];

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    // Cancelled rather than left filling: a lingering transform would trap the
    // sheets' position: fixed overlays inside this element.
    animations.forEach((a) => a.cancel());
    ghost.remove();
    delete document.documentElement.dataset.sliding;
  };
  void Promise.allSettled(animations.map((a) => a.finished)).then(finish);
  return finish;
}

interface Props {
  path: string;
  platform: string;
  children: ReactNode;
}

type Snapshot = { move: ScreenMove; popped: boolean; ghost: HTMLElement | null } | null;

class Screens extends Component<Props> {
  screen = createRef<HTMLDivElement>();
  stopSlide: (() => void) | null = null;
  stopScroll: (() => void) | null = null;

  componentDidMount() {
    if (this.props.platform !== "web") {
      this.takeOverScroll();
      // Back onto a signed-in screen from one outside the frame.
      if (poppedTo === this.props.path) this.stopScroll = holdScroll(rememberedScroll(this.props.path));
    }
    poppedTo = null;
  }

  componentWillUnmount() {
    if (this.props.platform !== "web") rememberScroll(this.props.path, window.scrollY);
    this.stopSlide?.();
    this.stopScroll?.();
  }

  getSnapshotBeforeUpdate(previous: Props): Snapshot {
    if (previous.path === this.props.path || this.props.platform === "web") return null;
    rememberScroll(previous.path, window.scrollY);
    this.stopSlide?.();
    this.stopScroll?.();
    const popped = poppedTo === this.props.path;
    const move = screenMove(previous.path, this.props.path, popped);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const screen = this.screen.current;
    return { move, popped, ghost: move !== "none" && !still && screen ? takeCopy(screen) : null };
  }

  componentDidUpdate(previous: Props, _state: unknown, snapshot: Snapshot) {
    if (previous.platform === "web" && this.props.platform !== "web") this.takeOverScroll();
    if (previous.path === this.props.path) return;
    poppedTo = null;
    if (!snapshot) return;
    // Back, a tab or a sub-view returns to where it was; a new screen starts at
    // the top; a link to a section is left to go there.
    const { path, platform } = this.props;
    if (!window.location.hash) {
      this.stopScroll = holdScroll(snapshot.popped || isTopScreen(path) ? rememberedScroll(path) : 0);
    }
    const screen = this.screen.current;
    if (snapshot.ghost && snapshot.move !== "none" && screen) {
      this.stopSlide = slide(screen, snapshot.ghost, snapshot.move, platform === "ios");
    }
  }

  /** The browser would restore the scroll before the old screen has been read. */
  takeOverScroll() {
    window.history.scrollRestoration = "manual";
  }

  render() {
    return (
      <div className="screens">
        <div ref={this.screen} className="screen">
          {this.props.children}
        </div>
      </div>
    );
  }
}

export function ScreenSlides({ children }: { children: ReactNode }) {
  return (
    <Screens path={usePathname()} platform={usePlatform()}>
      {children}
    </Screens>
  );
}
