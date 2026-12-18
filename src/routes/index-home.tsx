import { redirect } from "react-router";
import { readPinnedHomeRoute } from "#/hooks/use-pinned-home-route";
import { getAccountToken, getSession } from "#/utils/local-vault";

/**
 * The app opens on the account screen until there is a local session. A guest
 * session counts, so nobody is locked out.
 *
 * With a home pin set for the active backend + org, `/` redirects to the
 * pinned page. `readPinnedHomeRoute` only returns routes that currently
 * resolve (never `/` itself), so a stale pin falls back to the default
 * home with no error and no redirect loop; the built-in home stays
 * reachable unmodified at /conversations.
 */
export const clientLoader = () => {
  // A session without a server account token (for example from an older
  // build) must sign in again, so each vault belongs to one account.
  if (!getSession() || !getAccountToken()) return redirect("/login");
  const pinnedRoute = readPinnedHomeRoute();
  if (pinnedRoute) return redirect(pinnedRoute);
  return null;
};

export { default } from "./home";
