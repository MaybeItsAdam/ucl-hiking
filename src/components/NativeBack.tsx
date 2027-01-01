"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { backStep } from "@/lib/appRoutes";
import { closeTopLayer } from "@/lib/backLayers";

/** The paths behind this one, oldest first; null where the web view can't say. */
function earlierPaths(): string[] | null {
  const navigation = (window as { navigation?: { entries(): { url: string | null }[]; currentEntry: { index: number } | null } }).navigation;
  const index = navigation?.currentEntry?.index;
  if (!navigation || index === undefined || index < 0) return null;
  return navigation
    .entries()
    .slice(0, index)
    .map((entry) => (entry.url ? new URL(entry.url).pathname : "/"));
}

/**
 * Android's Back button. With the App plugin and no listener, Capacitor goes
 * back through history and then does nothing, so there is no way out of the
 * app. This closes what's on top, then goes to the screen underneath, and on
 * the first screen puts the app away, as a native app does.
 */
export function NativeBack() {
  const router = useRouter();

  useEffect(() => {
    if (Capacitor.getPlatform() !== "android" || !Capacitor.isPluginAvailable("App")) return;
    const listener = App.addListener("backButton", ({ canGoBack }) => {
      if (closeTopLayer()) return;
      // The signed-in frame names the member's first tab (AppShell).
      const home = document.querySelector("[data-home]")?.getAttribute("data-home") ?? "/";
      const step = backStep(window.location.pathname, earlierPaths(), home, canGoBack);
      if (step.type === "exit") void App.minimizeApp();
      else if (step.type === "history") window.history.go(-step.delta);
      else router.replace(step.href);
    });
    return () => {
      void listener.then((handle) => handle.remove());
    };
  }, [router]);

  return null;
}
