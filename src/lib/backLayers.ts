"use client";

import { useEffect, useRef } from "react";

/**
 * The things open on top of the page (sheets, a full-screen map, a zoomed page),
 * so Android's Back can close the top one instead of leaving the screen.
 */
const layers: Array<() => void> = [];

export function addBackLayer(close: () => void): () => void {
  layers.push(close);
  return () => {
    const at = layers.lastIndexOf(close);
    if (at !== -1) layers.splice(at, 1);
  };
}

/** Close whatever is on top. False when nothing is open. */
export function closeTopLayer(): boolean {
  const close = layers.at(-1);
  close?.();
  return Boolean(close);
}

/** While `open`, Back calls `close` rather than leaving the screen. */
export function useBackLayer(open: boolean, close: () => void) {
  // Kept in a ref so a new `close` on each render doesn't move this layer to the top.
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    return addBackLayer(() => latest.current());
  }, [open]);
}
