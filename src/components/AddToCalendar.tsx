"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarPlus } from "lucide-react";
import { deviceEvent, googleEventUrl } from "@/lib/calendarLinks";
import { HikingDevice, hasDevicePlugin, usePlatform } from "@/lib/device";
import type { IcsEvent } from "@/lib/ics";

/** How often the iPhone link is remade: well inside the key's fifteen minutes. */
const REMAKE_MS = 10 * 60 * 1000;

/**
 * "Add to calendar". On the website it downloads the .ics. In the phone app a
 * download goes nowhere, so: the phone's own new-event screen where the app has
 * our plugin; in an older Android app, Google Calendar filled in; in an older
 * iPhone app, the .ics opened in Safari, which offers to add it.
 */
export function AddToCalendar({ eventId, entry }: { eventId: string; entry: IcsEvent }) {
  const platform = usePlatform();
  const native = platform !== "web" && hasDevicePlugin();
  const [message, setMessage] = useState<string | null>(null);

  const label = (
    <>
      <CalendarPlus size={15} aria-hidden="true" />
      Add to calendar
    </>
  );
  const file = `/api/events/${eventId}/ics`;

  if (native) {
    const add = async () => {
      setMessage(null);
      try {
        await HikingDevice.addEvent(deviceEvent(entry));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Couldn't open your calendar.");
      }
    };
    return (
      <>
        <button type="button" className="kit-btn" onClick={add}>
          {label}
        </button>
        {message ? <p className="account-note" role="alert">{message}</p> : null}
      </>
    );
  }
  if (platform === "android") {
    return (
      <a className="kit-btn" href={googleEventUrl(entry)} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    );
  }
  if (platform === "ios") return <SafariCalendarLink eventId={eventId}>{label}</SafariCalendarLink>;
  return (
    <a className="kit-btn" href={file} download>
      {label}
    </a>
  );
}

/**
 * A new window from the iPhone app opens in Safari. The link is made before the
 * tap, as a window opened after waiting for one would be blocked.
 */
function SafariCalendarLink({ eventId, children }: { eventId: string; children: React.ReactNode }) {
  const [path, setPath] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const make = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${eventId}/ics`, { method: "POST" });
      const body = (await res.json()) as { path?: string };
      if (!res.ok || !body.path) throw new Error();
      setPath(body.path);
      setFailed(false);
    } catch {
      setPath(null);
      setFailed(true);
    }
  }, [eventId]);

  useEffect(() => {
    void Promise.resolve().then(make);
    const timer = setInterval(() => void make(), REMAKE_MS);
    const onShow = () => {
      if (!document.hidden) void make();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [make]);

  if (path) {
    return (
      <a className="kit-btn" href={path} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  return (
    <>
      {/* Until the link arrives (a moment), or if it couldn't be made. */}
      <button type="button" className="kit-btn" onClick={() => void make()}>
        {children}
      </button>
      {failed ? <p className="account-note" role="alert">Couldn&rsquo;t get the event. Check your connection and try again.</p> : null}
    </>
  );
}
