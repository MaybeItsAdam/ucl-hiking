import { describe, expect, it, vi } from "vitest";
import { addBackLayer, closeTopLayer } from "./backLayers";

describe("back layers", () => {
  it("closes the newest first and reports when there's nothing open", () => {
    const sheet = vi.fn();
    const map = vi.fn();
    const removeSheet = addBackLayer(sheet);
    const removeMap = addBackLayer(map);
    expect(closeTopLayer()).toBe(true);
    expect(map).toHaveBeenCalledTimes(1);
    expect(sheet).not.toHaveBeenCalled();
    removeMap();
    expect(closeTopLayer()).toBe(true);
    expect(sheet).toHaveBeenCalledTimes(1);
    removeSheet();
    expect(closeTopLayer()).toBe(false);
  });
});
