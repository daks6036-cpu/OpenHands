import { finishOAuth, startOAuth } from "#/utils/control-plane";

/**
 * The browser half of Google and Apple sign-in. The server
 * (scripts/evercode-sign-in.mjs) talks to the provider and checks its answer.
 * It sends the browser back to `/login#sign-in=<ticket>`. A ticket counts only
 * together with the key that this tab kept from the start.
 */

export type SignInProvider = "google" | "apple";

export interface SignInTicket {
  ticket: string;
  browserKey: string;
}

const BROWSER_KEY = "evercode.sign-in-key.v1";

/** The address to register at Google or Apple for this server. */
export const signInCallbackUrl = (provider: SignInProvider) =>
  `${window.location.origin}/evercode/api/accounts/oauth/${provider}/callback`;

/** Leave this page for the provider's own sign-in page. */
export async function startProviderSignIn(
  provider: SignInProvider,
): Promise<void> {
  const { url, browserKey } = await startOAuth(provider);
  window.sessionStorage.setItem(BROWSER_KEY, browserKey);
  window.location.assign(url);
}

/** Read a returning sign-in once. Null when this visit is not one. */
export function takeSignInTicket(): SignInTicket | null {
  const ticket = new URLSearchParams(window.location.hash.slice(1)).get(
    "sign-in",
  );
  if (!ticket) return null;
  // Clear the address, so a reload or a copied link does not send it again.
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
  const browserKey = window.sessionStorage.getItem(BROWSER_KEY) ?? "";
  window.sessionStorage.removeItem(BROWSER_KEY);
  return { ticket, browserKey };
}

export const finishProviderSignIn = (
  ticket: SignInTicket,
  answers: { passphrase?: string; totp?: string } = {},
) => finishOAuth({ ...ticket, ...answers });
