/** Where each screen was scrolled to, so a tab or a screen you go back to is as you left it. */
const places = new Map<string, number>();

export const rememberScroll = (path: string, y: number) => void places.set(path, y);
export const rememberedScroll = (path: string) => places.get(path) ?? 0;

/**
 * Scroll to `y`, and keep trying while the page is still too short to get there
 * (it may arrive behind a skeleton). A touch hands the scroll back at once.
 */
export function holdScroll(y: number, waitMs = 4000): () => void {
  let frame = 0;
  const until = performance.now() + waitMs;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("touchstart", stop);
    window.removeEventListener("wheel", stop);
  };
  const step = () => {
    // "instant": the page's own CSS asks for smooth scrolling.
    window.scrollTo({ top: y, behavior: "instant" });
    if (Math.abs(window.scrollY - y) > 1 && performance.now() < until) frame = requestAnimationFrame(step);
    else stop();
  };
  window.addEventListener("touchstart", stop, { passive: true });
  window.addEventListener("wheel", stop, { passive: true });
  step();
  return stop;
}
