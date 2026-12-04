import { describe, expect, it } from "vitest";
import { androidIntentUrl, isAppPath, parseAppLink } from "@/lib/appLinks";

describe("app links", () => {
  it("claims the homepage, portal, account and walks, and nothing else", () => {
    expect(isAppPath("/")).toBe(true);
    expect(isAppPath("/portal/equipment")).toBe(true);
    expect(isAppPath("/walks")).toBe(true);
    expect(isAppPath("/portalx")).toBe(false);
    expect(isAppPath("/auth/callback")).toBe(false);
    expect(isAppPath("/api/events")).toBe(false);
  });

  it("reads a link to one of our pages as an in-app path", () => {
    expect(parseAppLink("https://www.uclhiking.org/portal/events/abc?x=1#top")).toBe("/portal/events/abc?x=1#top");
    expect(parseAppLink("https://uclhiking.org/")).toBe("/");
    expect(parseAppLink("https://evil.example/portal")).toBeNull();
    expect(parseAppLink("http://www.uclhiking.org/portal")).toBeNull();
    expect(parseAppLink("https://www.uclhiking.org/auth/callback?code=1")).toBeNull();
    expect(parseAppLink("uclhiking://auth?x")).toBeNull();
  });

  it("builds an intent link with a store fallback", () => {
    expect(androidIntentUrl("/walks", "https://play.example/app")).toBe(
      "intent://www.uclhiking.org/walks#Intent;scheme=https;package=org.uclhiking.app;S.browser_fallback_url=https%3A%2F%2Fplay.example%2Fapp;end",
    );
  });
});
