import { Capacitor } from "@capacitor/core";
import { HikingDevice, hasDevicePlugin } from "@/lib/device";

/**
 * Saves a file the member asked for. The phone app's web views ignore download
 * links, so there the file goes to the phone's own save screen (Android, newer
 * builds) or share sheet (iPhone), and nowhere else. It's never put in a URL or
 * on the clipboard, and no copy of ours is left behind.
 *
 * "unsupported" is the Android app built before the plugin: it can do neither.
 */
export type SaveResult = "saved" | "handed-over" | "cancelled" | "unsupported" | "failed";

export async function saveTextFile(name: string, mimeType: string, text: string): Promise<SaveResult> {
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    return "handed-over";
  }
  try {
    if (Capacitor.getPlatform() === "android" && hasDevicePlugin()) {
      const { saved } = await HikingDevice.saveFile({ name, mimeType, data: text });
      return saved ? "saved" : "cancelled";
    }
    const file = new File([text], name, { type: mimeType });
    if (!navigator.canShare?.({ files: [file] })) return "unsupported";
    await navigator.share({ files: [file] });
    return "handed-over";
  } catch (error) {
    return error instanceof Error && error.name === "AbortError" ? "cancelled" : "failed";
  }
}
