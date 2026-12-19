import { readEnv } from "#/utils/brand";
import { randomUUID } from "#/utils/random-uuid";

/**
 * Google sign-in for a single-page app: the OAuth implicit flow returns an
 * access token in the URL fragment, then the token reads the profile. No
 * client secret is needed, which is why it can run from the browser alone.
 *
 * Apple needs a client secret minted by a server, so it stays off until a
 * deployment supplies one. The login page says so instead of pretending.
 */

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_USERINFO_ENDPOINT =
  "https://www.googleapis.com/oauth2/v3/userinfo";
const GOOGLE_STATE_KEY = "evercode.oauth.state";

export interface OAuthProfile {
  email: string;
  name: string;
}

export function getGoogleClientId(): string | null {
  return readEnv(
    (import.meta as { env?: Record<string, unknown> }).env
      ?.VITE_GOOGLE_CLIENT_ID,
  );
}

export function getAppleClientId(): string | null {
  return readEnv(
    (import.meta as { env?: Record<string, unknown> }).env
      ?.VITE_APPLE_CLIENT_ID,
  );
}

/** Build the consent URL and remember a state value to check on return. */
export function startGoogleSignIn(): void {
  const clientId = getGoogleClientId();
  if (!clientId) throw new Error("Google sign-in is not set up on this host.");
  const state = randomUUID();
  window.sessionStorage.setItem(GOOGLE_STATE_KEY, state);
  const redirectUri = `${window.location.origin}/login`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "token",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  window.location.assign(`${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`);
}

/** Read a returning Google redirect. Returns null when this is not one. */
export async function finishGoogleSignIn(): Promise<OAuthProfile | null> {
  const hash = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : "";
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const accessToken = params.get("access_token");
  if (!accessToken) return null;

  const expectedState = window.sessionStorage.getItem(GOOGLE_STATE_KEY);
  const returnedState = params.get("state");
  // Clear the fragment so a refresh cannot replay a stale token.
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
  if (expectedState && returnedState && expectedState !== returnedState) {
    throw new Error("The Google sign-in response did not match this request.");
  }
  window.sessionStorage.removeItem(GOOGLE_STATE_KEY);

  const response = await fetch(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    throw new Error("Google did not return a profile for this sign-in.");
  }
  const profile = (await response.json()) as {
    email?: string;
    name?: string;
  };
  if (!profile.email) throw new Error("Google returned no email address.");
  return { email: profile.email, name: profile.name ?? profile.email };
}
