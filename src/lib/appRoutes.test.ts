import { describe, expect, it } from "vitest";
import { backStep, parentOf, screenMove } from "./appRoutes";

const HOME = "/portal/events";
const back = (path: string, earlier: string[] | null = [], canGoBack = false) => backStep(path, earlier, HOME, canGoBack);

describe("backStep", () => {
  it("leaves the app from the first screen", () => {
    expect(back("/portal/events")).toEqual({ type: "exit" });
    expect(back("/")).toEqual({ type: "exit" });
    expect(back("/portal")).toEqual({ type: "exit" });
    expect(back("/portal/events", ["/account", "/portal/events/abc"])).toEqual({ type: "exit" });
  });

  it("uses the first tab someone has, for alumni", () => {
    expect(backStep("/portal/navigator", [], "/portal/navigator")).toEqual({ type: "exit" });
    expect(backStep("/account", [], "/portal/navigator")).toEqual({ type: "go", href: "/portal/navigator" });
  });

  it("goes from another tab to the first, without walking through tabs", () => {
    expect(back("/account", ["/portal/members"])).toEqual({ type: "go", href: HOME });
    expect(back("/portal/equipment", [HOME])).toEqual({ type: "history", delta: 1 });
    expect(back("/portal/equipment", [HOME, "/portal/members"])).toEqual({ type: "history", delta: 2 });
  });

  it("goes back through history from a screen", () => {
    expect(back("/portal/events/abc", [HOME])).toEqual({ type: "history", delta: 1 });
    expect(back("/portal/events/abc", [HOME, "/portal/events/rota"])).toEqual({ type: "history", delta: 1 });
    expect(back("/portal/events/map", [HOME, "/portal/events/map"])).toEqual({ type: "history", delta: 2 });
  });

  it("goes to the parent when there's nothing behind", () => {
    expect(back("/portal/events/abc")).toEqual({ type: "go", href: HOME });
    expect(back("/portal/events/abc/day")).toEqual({ type: "go", href: "/portal/events/abc" });
    expect(back("/portal/navigator/12")).toEqual({ type: "go", href: "/portal/navigator" });
    expect(back("/account/delete")).toEqual({ type: "go", href: "/account" });
    expect(back("/privacy")).toEqual({ type: "go", href: "/" });
  });

  it("goes from a sub-view to its tab, not through its siblings", () => {
    expect(back("/portal/events/programme", [HOME, "/portal/events/rota"])).toEqual({ type: "history", delta: 2 });
    expect(back("/portal/club/links", ["/portal/club/broadcast"])).toEqual({ type: "go", href: "/portal/club" });
    expect(back("/portal/events/mine")).toEqual({ type: "go", href: HOME });
  });

  it("doesn't walk back into member pages from the sign-in screen", () => {
    expect(back("/auth/signin", ["/account"])).toEqual({ type: "exit" });
    expect(back("/auth/signin", ["/"])).toEqual({ type: "history", delta: 1 });
    expect(back("/portal/events/abc", ["/auth/signin"])).toEqual({ type: "go", href: HOME });
  });

  it("falls back to canGoBack where history can't be listed", () => {
    expect(back("/portal/events/abc", null, true)).toEqual({ type: "history", delta: 1 });
    expect(back("/portal/events/abc", null, false)).toEqual({ type: "go", href: HOME });
  });

  it("ignores queries and hashes", () => {
    expect(back("/portal/events?x=1#y")).toEqual({ type: "exit" });
  });
});

describe("parentOf", () => {
  it("finds the screen underneath", () => {
    expect(parentOf("/portal/events/routes/9", HOME)).toBe("/portal/events/routes");
    expect(parentOf("/portal/club/handbook/x", HOME)).toBe("/portal/club/handbook");
    expect(parentOf("/portal/handbook/x", HOME)).toBe("/portal/handbook");
    expect(parentOf("/portal/inbox", HOME)).toBe(HOME);
  });
});

describe("screenMove", () => {
  it("doesn't slide between tabs or sub-views", () => {
    expect(screenMove(HOME, "/portal/members", false)).toBe("none");
    expect(screenMove(HOME, "/portal/events/rota", false)).toBe("none");
    expect(screenMove("/portal/events/rota", HOME, true)).toBe("none");
    expect(screenMove("/portal/events/abc", "/portal/members", false)).toBe("none");
  });

  it("pushes onto a screen and pops off it", () => {
    expect(screenMove(HOME, "/portal/events/abc", false)).toBe("push");
    expect(screenMove("/portal/events/abc", HOME, true)).toBe("pop");
    expect(screenMove("/portal/events/abc", HOME, false)).toBe("pop");
    expect(screenMove("/portal/events/abc", "/portal/events/abc/day", false)).toBe("push");
    expect(screenMove("/portal/events/abc/day", "/portal/events/abc", false)).toBe("pop");
    expect(screenMove("/portal/events/routes/9", "/portal/events/abc", false)).toBe("push");
    expect(screenMove("/portal/events/routes/9", "/portal/events/abc", true)).toBe("pop");
  });
});
