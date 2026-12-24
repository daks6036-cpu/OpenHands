/**
 * Google and Apple sign-in for the control plane (OpenID Connect, authorization
 * code flow).
 *
 * 1. `start` gives the page the provider's address, and a key that stays in
 *    that browser tab.
 * 2. The provider sends the browser to `callback`. The server trades the code
 *    for an identity token, checks it, and gives the browser a ticket.
 * 3. The page trades the ticket and its key for the identity, with `redeem`.
 *    A ticket is useless without the key, so a link cannot sign a visitor in to
 *    somebody else's account.
 *
 * The settings are in `sign-in.env` in the state folder, not in environment
 * variables: every agent and every command it runs would inherit those.
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

const SETTINGS_FILE = "sign-in.env";
const AT_PROVIDER_MS = 10 * 60_000;
const TICKET_MS = 5 * 60_000;
const MAX_TICKET_USES = 5;
const MAX_OPEN_SIGN_INS = 5000;
const REQUEST_TIMEOUT_MS = 15_000;

const PROVIDERS = {
  google: {
    label: "Google",
    needs: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    keysUrl: "https://www.googleapis.com/oauth2/v3/certs",
    issuers: ["https://accounts.google.com", "accounts.google.com"],
  },
  apple: {
    label: "Apple",
    needs: [
      "APPLE_CLIENT_ID",
      "APPLE_TEAM_ID",
      "APPLE_KEY_ID",
      "APPLE_PRIVATE_KEY_FILE",
    ],
    authorizeUrl: "https://appleid.apple.com/auth/authorize",
    tokenUrl: "https://appleid.apple.com/auth/token",
    keysUrl: "https://appleid.apple.com/auth/keys",
    issuers: ["https://appleid.apple.com"],
  },
};

const secret = () => randomBytes(32).toString("base64url");
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (part) =>
  JSON.parse(Buffer.from(String(part), "base64url").toString("utf8"));

/**
 * Read the settings once, at start. A provider with a missing or unreadable
 * setting is off, and the log says why.
 *
 * @param {string} stateDir
 * @param {(message: string) => void} [log]
 */
export function loadSignInConfig(stateDir, log = console.error) {
  const file = join(stateDir, SETTINGS_FILE);
  let values = {};
  try {
    values = parseEnv(readFileSync(file, "utf8"));
  } catch (cause) {
    if (cause.code !== "ENOENT") {
      log(`[sign-in] Google and Apple are off: ${cause.message}`);
    }
  }
  const value = (name) => String(values[name] ?? "").trim();
  const isReady = (id) => {
    const missing = PROVIDERS[id].needs.filter((name) => !value(name));
    if (missing.length > 0 && missing.length < PROVIDERS[id].needs.length) {
      log(
        `[sign-in] ${PROVIDERS[id].label} is off: ${file} has no ${missing.join(", ")}`,
      );
    }
    return missing.length === 0;
  };

  const config = { google: null, apple: null };
  if (isReady("google")) {
    config.google = {
      clientId: value("GOOGLE_CLIENT_ID"),
      clientSecret: value("GOOGLE_CLIENT_SECRET"),
    };
  }
  if (isReady("apple")) {
    try {
      config.apple = {
        clientId: value("APPLE_CLIENT_ID"),
        teamId: value("APPLE_TEAM_ID"),
        keyId: value("APPLE_KEY_ID"),
        privateKey: createPrivateKey(
          readFileSync(resolve(stateDir, value("APPLE_PRIVATE_KEY_FILE"))),
        ),
      };
    } catch (cause) {
      log(
        `[sign-in] Apple is off: cannot read APPLE_PRIVATE_KEY_FILE: ${cause.message}`,
      );
    }
  }
  return config;
}

/** Apple takes a short-lived token signed with your key instead of a secret. */
function appleClientSecret({ clientId, teamId, keyId, privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "ES256", kid: keyId })}.${encode({
    iss: teamId,
    iat: now,
    exp: now + 300,
    aud: "https://appleid.apple.com",
    sub: clientId,
  })}`;
  const signature = sign("sha256", Buffer.from(unsigned), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${unsigned}.${signature.toString("base64url")}`;
}

/** Google and Apple refuse some addresses. Say so before the user goes there. */
function assertUsableOrigin(id, origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error("The browser did not say which address it is on.");
  }
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const isDomain = !isLocal && !isIP(url.hostname.replace(/^\[|\]$/g, ""));
  if (url.protocol === "https:" && isDomain) return;
  if (id === "google" && isLocal) return;
  throw new Error(
    id === "google"
      ? `Google sign-in works on https:// with a domain, or on http://localhost. This page is on ${url.origin}.`
      : `Apple sign-in works only on https:// with a domain. This page is on ${url.origin}.`,
  );
}

async function readAnswer(label, url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new Error(
      `This server cannot reach ${label}: ${cause.cause?.message ?? cause.message}`,
    );
  }
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer) {
    const reason = [answer?.error, answer?.error_description]
      .filter(Boolean)
      .join(", ");
    throw new Error(
      `${label} refused the sign-in: ${reason || `status ${response.status}`}`,
    );
  }
  return answer;
}

/** The claims of an identity token, after every check the standard asks for. */
async function checkedClaims(provider, idToken, { clientId, nonce }) {
  const [head, body, signature] = String(idToken).split(".");
  const { alg, kid } = decode(head);
  const { keys } = await readAnswer(provider.label, provider.keysUrl);
  const jwk = keys?.find((key) => key.kid === kid);
  const isSigned =
    alg === "RS256" &&
    jwk !== undefined &&
    verify(
      "sha256",
      Buffer.from(`${head}.${body}`),
      createPublicKey({ key: jwk, format: "jwk" }),
      Buffer.from(String(signature), "base64url"),
    );
  const claims = decode(body);
  const problem =
    (!isSigned && "wrong signature") ||
    (!provider.issuers.includes(claims.iss) && "wrong issuer") ||
    (claims.aud !== clientId && "made for another app") ||
    (!(claims.exp * 1000 > Date.now()) && "expired") ||
    (claims.nonce !== nonce && "made for another sign-in") ||
    (!claims.sub && "no user id");
  if (problem) {
    throw new Error(
      `The identity token from ${provider.label} is not valid: ${problem}.`,
    );
  }
  return claims;
}

/** Apple posts the name beside the token, and only on the first sign-in. */
function appleName(user) {
  try {
    const { firstName, lastName } = JSON.parse(user).name;
    return [firstName, lastName].filter(Boolean).join(" ");
  } catch {
    return "";
  }
}

/** Values that work once, for a limited time. */
function createOnceStore() {
  const entries = new Map();
  return {
    put(id, entry, ttlMs) {
      const now = Date.now();
      for (const [key, value] of entries) {
        if (value.expiresAt <= now) entries.delete(key);
      }
      if (entries.size >= MAX_OPEN_SIGN_INS) {
        entries.delete(entries.keys().next().value);
      }
      entries.set(id, { entry, expiresAt: now + ttlMs });
    },
    take(id) {
      const found = entries.get(id);
      entries.delete(id);
      return found && found.expiresAt > Date.now() ? found.entry : null;
    },
  };
}

/** @param {ReturnType<typeof loadSignInConfig>} config */
export function createSignIn(config) {
  const atProvider = createOnceStore();
  const tickets = createOnceStore();

  async function identityFrom(id, attempt, params) {
    const provider = PROVIDERS[id];
    const client = config[id];
    if (/^(access_denied|user_cancelled_authorize)$/.test(params.error)) {
      throw new Error(`The ${provider.label} sign-in was cancelled.`);
    }
    if (!params.code) {
      throw new Error(
        `${provider.label} did not finish the sign-in: ${params.error || "no code"}`,
      );
    }
    const answer = await readAnswer(provider.label, provider.tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: params.code,
        redirect_uri: attempt.redirectUri,
        client_id: client.clientId,
        client_secret:
          id === "apple" ? appleClientSecret(client) : client.clientSecret,
        ...(id === "google" ? { code_verifier: attempt.codeVerifier } : {}),
      }),
    });
    const claims = await checkedClaims(provider, answer.id_token, {
      clientId: client.clientId,
      nonce: attempt.nonce,
    });
    return {
      provider: id,
      label: provider.label,
      subject: String(claims.sub),
      email: String(claims.email ?? "").toLowerCase(),
      // Apple sends this as text in some answers.
      emailVerified: String(claims.email_verified) === "true",
      name: (id === "apple" ? appleName(params.user) : claims.name) || "",
    };
  }

  return {
    /** Which providers are set up. */
    available: { google: config.google !== null, apple: config.apple !== null },

    /** Where to send the browser. `origin` is the address the page is on. */
    start(id, origin) {
      const provider = PROVIDERS[id];
      const client = config[id];
      if (!provider || !client) {
        throw new Error("That sign-in is not set up on this server.");
      }
      assertUsableOrigin(id, origin);
      const state = secret();
      const attempt = {
        id,
        nonce: secret(),
        codeVerifier: secret(),
        browserKey: secret(),
        redirectUri: `${new URL(origin).origin}/evercode/api/accounts/oauth/${id}/callback`,
      };
      atProvider.put(state, attempt, AT_PROVIDER_MS);

      const url = new URL(provider.authorizeUrl);
      url.search = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: attempt.redirectUri,
        response_type: "code",
        state,
        nonce: attempt.nonce,
        ...(id === "google"
          ? {
              scope: "openid email profile",
              prompt: "select_account",
              code_challenge_method: "S256",
              code_challenge: createHash("sha256")
                .update(attempt.codeVerifier)
                .digest("base64url"),
            }
          : // Apple insists on form_post when it is asked for a name or email.
            { scope: "name email", response_mode: "form_post" }),
      }).toString();
      return { url: url.toString(), browserKey: attempt.browserKey };
    },

    /** Handle the provider's answer. Never throws: the ticket holds the error. */
    async callback(id, params) {
      const attempt = atProvider.take(params.state);
      // Nothing is stored for a made-up answer. The page says "too long".
      if (attempt?.id !== id) return "expired";
      const result = { browserKey: attempt.browserKey, uses: 0 };
      try {
        result.identity = await identityFrom(id, attempt, params);
      } catch (cause) {
        console.error(`[sign-in] ${id}: ${cause.message}`);
        result.error = cause.message;
      }
      const ticket = secret();
      tickets.put(ticket, result, TICKET_MS);
      return ticket;
    },

    /** The identity behind a ticket. A ticket works once. */
    redeem(ticket, browserKey) {
      const result = tickets.take(ticket);
      if (!result) {
        throw new Error("This sign-in took too long. Start it again.");
      }
      if (result.error) throw new Error(result.error);
      if (result.browserKey !== browserKey) {
        throw new Error(
          "This sign-in was started in another tab. Start again.",
        );
      }
      return {
        identity: result.identity,
        /** Give the ticket back, for the page to add a two-factor code. */
        keep() {
          result.uses += 1;
          if (result.uses < MAX_TICKET_USES) {
            tickets.put(ticket, result, TICKET_MS);
          }
        },
      };
    },
  };
}
