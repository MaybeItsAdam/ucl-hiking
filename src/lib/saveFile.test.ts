import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ platform: "web", plugin: false, saveFile: vi.fn() }));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => phone.platform !== "web", getPlatform: () => phone.platform },
}));
vi.mock("@/lib/device", () => ({
  hasDevicePlugin: () => phone.plugin,
  HikingDevice: { saveFile: phone.saveFile },
}));

import { saveTextFile } from "./saveFile";

const save = () => saveTextFile("members.csv", "text/csv", "Name\nA");
const share = vi.fn();
const canShare = vi.fn();

beforeEach(() => {
  phone.platform = "android";
  phone.plugin = false;
  phone.saveFile.mockReset();
  share.mockReset();
  canShare.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("saveTextFile in the app", () => {
  it("uses Android's save screen where the app has the plugin", async () => {
    phone.plugin = true;
    phone.saveFile.mockResolvedValueOnce({ saved: true }).mockResolvedValueOnce({ saved: false });
    expect(await save()).toBe("saved");
    expect(phone.saveFile).toHaveBeenCalledWith({ name: "members.csv", mimeType: "text/csv", data: "Name\nA" });
    expect(await save()).toBe("cancelled");
    phone.saveFile.mockRejectedValueOnce(new Error("disk full"));
    expect(await save()).toBe("failed");
  });

  it("says it can't on an older Android app", async () => {
    vi.stubGlobal("navigator", {});
    expect(await save()).toBe("unsupported");
  });

  it("uses the share sheet on iPhone, with the whole file", async () => {
    phone.platform = "ios";
    canShare.mockReturnValue(true);
    vi.stubGlobal("navigator", { canShare, share });
    expect(await save()).toBe("handed-over");
    const [file] = share.mock.calls[0][0].files as File[];
    expect(file.name).toBe("members.csv");
    expect(await file.text()).toBe("Name\nA");

    share.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "AbortError" }));
    expect(await save()).toBe("cancelled");
  });
});
