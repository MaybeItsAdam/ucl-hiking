"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { X } from "lucide-react";
import { androidIntentUrl, isAppPath } from "@/lib/appLinks";
import { APP_STORE_URL, PLAY_STORE_URL } from "@/lib/seo";

// Set by the native shell (capacitor.config.ts appendUserAgent).
const APP_USER_AGENT = "UCLHikingApp";
const DISMISSED_KEY = "hiking:app-banner-dismissed";
const DISMISS_DAYS = 30;

type Platform = "android" | "ios";

/**
 * On a phone's browser, a bar offering the app: "Open" on Android (an intent
 * link that opens the page in the app, or the Play Store without it), "Get"
 * on iOS browsers other than Safari. iOS Safari shows Apple's own Smart App
 * Banner instead (the itunes metadata in app/layout), which already says Open
 * when the app is installed. Links to these pages open the app by themselves
 * once a build with the wider app links is installed (lib/appLinks).
 *
 * Never in the app, never on desktop, only on pages the app claims, and gone
 * for a month once dismissed.
 */
export function OpenInAppBanner() {
  const pathname = usePathname();
  const [platform, setPlatform] = useState<Platform | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.resolve().then(() => {
      if (!alive) return;
      const ua = navigator.userAgent;
      if (ua.includes(APP_USER_AGENT) || Capacitor.isNativePlatform()) return;
      try {
        const at = Number(localStorage.getItem(DISMISSED_KEY) ?? 0);
        if (at && Date.now() - at < DISMISS_DAYS * 86_400_000) return;
      } catch {
        // No storage: show it; dismissing then only lasts the visit.
      }
      if (/Android/i.test(ua)) setPlatform("android");
      // Safari on iOS has the Smart App Banner; other iOS browsers don't.
      else if (/iPhone|iPad|iPod/i.test(ua) && /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//i.test(ua)) setPlatform("ios");
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!platform || !isAppPath(pathname ?? "/")) return null;

  function dismiss() {
    setPlatform(null);
    try {
      localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    } catch {
      // Only for this visit, then.
    }
  }

  const href =
    platform === "android"
      ? androidIntentUrl(`${window.location.pathname}${window.location.search}`, PLAY_STORE_URL)
      : APP_STORE_URL;

  return (
    <aside className="app-banner" aria-label="Get the app">
      <button type="button" className="app-banner-close" onClick={dismiss} aria-label="Not now">
        <X size={16} aria-hidden="true" />
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="app-banner-icon" src="/icon-192.png" alt="" width={36} height={36} />
      <span className="app-banner-text">
        <strong>UCL Hiking Club</strong>
        <span>Walks, kit and alerts in the app</span>
      </span>
      <a className="kit-btn primary app-banner-open" href={href} onClick={() => platform === "ios" && dismiss()}>
        {platform === "android" ? "Open" : "Get"}
      </a>
    </aside>
  );
}
