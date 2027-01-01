import type { ReactNode } from "react";
import Link from "next/link";
import { ClubMark } from "@/components/ClubMark";
import { AccountButton } from "@/components/AccountButton";
import { AppNavProvider, AppTabs } from "@/components/AppNav";
import { AppTitleBar } from "@/components/AppTitleBar";
import { InboxBell } from "@/components/InboxBell";
import { PullToRefresh } from "@/components/PullToRefresh";
import { ScreenSlides } from "@/components/ScreenSlides";
import { TabSwipe } from "@/components/TabSwipe";
import { canUseKit, profileOf } from "@/lib/access";
import { APP_PAGE_HREFS, availablePages } from "@/lib/app-pages";
import { ALUMNI_PAGES } from "@/lib/alumni";
import { getArchiveViewer } from "@/lib/archiveViewer";
import { canHandleKit } from "@/lib/kitHandlers";
import { sharedWith } from "@/lib/handbook";
import { getCurrentMember, getRolePreviewState } from "@/lib/session";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";

/** Whether the committee have shared a handbook page with this member, which earns them the Handbook tab. */
async function hasSharedHandbook(isWalkLeader: boolean): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const { count, error } = await getSupabaseAdmin()
    .from("club_docs")
    .select("slug", { count: "exact", head: true })
    .in("visibility", sharedWith(isWalkLeader));
  return !error && (count ?? 0) > 0;
}

/**
 * Full-width frame for the signed-in app. The tabs sit in the top bar on wide
 * screens and become a bottom tab bar on phones and in the native app, where
 * the page title takes over the top and pulling down reloads the page.
 *
 * Rendered once by the (app) layout, so it stays on screen while the tabs
 * change underneath it instead of being rebuilt by every page.
 */
export async function AppShell({ children }: { children: ReactNode }) {
  const member = await getCurrentMember();
  const previewState = await getRolePreviewState();
  const profile = member ? profileOf(member) : null;
  const [sharedHandbook, kitHandler] = await Promise.all([
    // The committee read the handbook from Club, so only ask for everyone else.
    member && !member.governance_role ? hasSharedHandbook(member.is_walk_leader) : false,
    // A member granted scanning by hand, who has no kit tab otherwise.
    member && profile && !canUseKit(profile) ? canHandleKit(member) : false,
  ]);
  // A lapsed member with alumni access gets the Navigator (and its photo
  // archive) and settings; every other page turns them away on its own.
  const alumnus = !member && (await getArchiveViewer())?.standing === "alumnus";
  const pages = alumnus ? [...ALUMNI_PAGES] : availablePages(profile, sharedHandbook, kitHandler);

  // The homepage is the website's front door and asks you to sign in, so a
  // signed-in member's brand link stays in the app, on their first tab.
  const homeHref = (member || alumnus) && pages.length > 0 ? APP_PAGE_HREFS[pages[0]] : "/";

  return (
    <AppNavProvider pages={pages}>
      <div className={`app-shell${pages.length > 1 ? " has-tabs" : ""}`} data-home={homeHref}>
        <header className="app-bar">
          <Link className="app-brand" href={homeHref} aria-label="UCL Hiking Club home">
            <ClubMark size={30} />
            <span>UCL Hiking</span>
          </Link>
          <AppTabs />
          {member ? <InboxBell className="app-bar-inbox" /> : null}
          {previewState.canPreviewRoles && (
            <div className="app-bar-account">
              <AccountButton
                member={member}
                canPreviewRoles={previewState.canPreviewRoles}
                previewableRoles={previewState.previewableRoles}
                preview={previewState.preview}
                realMember={previewState.realMember}
              />
            </div>
          )}
        </header>
        <AppTitleBar inbox={Boolean(member)} />
        <main className="app-main">
          <PullToRefresh>
            <TabSwipe>
              <ScreenSlides>{children}</ScreenSlides>
            </TabSwipe>
          </PullToRefresh>
        </main>
      </div>
    </AppNavProvider>
  );
}
