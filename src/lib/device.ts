"use client";

import { useSyncExternalStore } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * What the phone app does that its web view can't. Our own small plugin:
 * android/…/DevicePlugin.java and ios/App/App/DevicePlugin.swift. The site is
 * newer than some installed apps, so check `hasDevicePlugin` and keep a fallback.
 */
interface DevicePlugin {
  /** Opens the phone's "new event" screen, filled in. */
  addEvent(event: DeviceEvent): Promise<void>;
  /** Android: the system "save file" screen. `saved` is false if they backed out. */
  saveFile(file: { name: string; mimeType: string; data: string }): Promise<{ saved: boolean }>;
  /** Android: whether any app opens links of this scheme. */
  canOpen(options: { scheme: string }): Promise<{ value: boolean }>;
}

export interface DeviceEvent {
  title: string;
  /** ms since 1970; for an all-day event, midnight UTC of the first day and of the day after the last. */
  start: number;
  end: number;
  allDay: boolean;
  location: string;
  notes: string;
}

export const HikingDevice = registerPlugin<DevicePlugin>("HikingDevice");

export const hasDevicePlugin = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("HikingDevice");

const never = () => () => {};

/** "android" or "ios" in the phone app, "web" otherwise (and while rendering on the server). */
export function usePlatform(): string {
  return useSyncExternalStore(
    never,
    () => (Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web"),
    () => "web",
  );
}
