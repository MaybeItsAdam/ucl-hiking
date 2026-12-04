import { KIT_LINK_HOSTS } from "@/lib/kitTag";

/**
 * Website links the installed app opens itself (iOS Universal Links, Android
 * App Links), so following a link to the club's site lands in the app when
 * it's there. Kept in step by hand with:
 *
 * - public/.well-known/apple-app-site-association (iOS)
 * - android/app/src/main/AndroidManifest.xml intent filters (Android)
 *
 * Both only take effect in an app build that ships them (the iOS entitlement
 * is already applinks:www.uclhiking.org). /kit/<id> is handled separately
 * (lib/kitTag). Sign-in, the API, calendar feeds and media stay in the
 * browser: a magic link must finish where it was asked for.
 */
export const APP_LINK_PREFIXES: readonly string[] = ["/portal", "/account", "/walks"];

/** The canonical host the app links are registered for. */
export const APP_LINK_HOST = "www.uclhiking.org";

/** The Android package, for intent:// links from the "Open in the app" banner. */
export const ANDROID_PACKAGE = "org.uclhiking.app";

/** Whether the app claims this path: the homepage, or under one of the prefixes. */
export function isAppPath(pathname: string): boolean {
  if (pathname === "/" || pathname === "") return true;
  return APP_LINK_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * The in-app path (with query and hash) for a link that opened the app, or
 * null if it isn't a link to one of our pages the app claims.
 */
export function parseAppLink(raw: string, extraHosts: readonly string[] = []): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const extra = extraHosts.map((h) => h.toLowerCase());
  const known = KIT_LINK_HOSTS.includes(host) || extra.includes(host) || extra.includes(url.host.toLowerCase());
  if (!known) return null;
  const insecureOk = host === "localhost" || extra.includes(host) || extra.includes(url.host.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && insecureOk)) return null;
  if (!isAppPath(url.pathname)) return null;
  return `${url.pathname || "/"}${url.search}${url.hash}`;
}

/**
 * An Android intent:// link that opens this page in the app, or the Play Store
 * listing when the app isn't installed (or is too old to claim the path).
 */
export function androidIntentUrl(pathAndQuery: string, fallback: string): string {
  const path = pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`;
  return (
    `intent://${APP_LINK_HOST}${path}#Intent;scheme=https;package=${ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallback)};end`
  );
}
