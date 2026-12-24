// @vitest-environment node
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { http, HttpResponse } from "msw";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { server as mswServer } from "#/mocks/node";

/**
 * Google and Apple sign-in through the control plane over real HTTP. Google and
 * Apple are played by handlers on their real addresses, with really signed
 * tokens, so every check runs as it does in production.
 */

const SESSION_KEY = "test-session-key";
const ORIGIN = "https://agents.example.com";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-sign-in-"));

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const strangerRsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const appleKey = generateKeyPairSync("ec", { namedCurve: "P-256" });

type Provider = "google" | "apple";
type Claims = Record<string, unknown>;

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

function idToken(claims: Claims, key = rsa.privateKey, alg = "RS256") {
  const unsigned = `${encode({ alg, kid: "key-1" })}.${encode(claims)}`;
  return `${unsigned}.${sign("sha256", Buffer.from(unsigned), key).toString("base64url")}`;
}

const ISSUER = {
  google: "https://accounts.google.com",
  apple: "https://appleid.apple.com",
};
const CLIENT_ID = {
  google: "google-client",
  apple: "com.example.agents.web",
};

let front: Server;
let base = "";
let totpNow: (secret: string) => string;
let tokenRequests: URLSearchParams[] = [];
let answerWith: () => Response | Promise<Response>;

async function api(
  method: string,
  path: string,
  options: { body?: unknown; token?: string; origin?: string } = {},
) {
  const response = await fetch(`${base}/evercode/api${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-session-api-key": SESSION_KEY,
      // The page's own address, as a proxy in front of the server passes it on.
      origin: options.origin ?? ORIGIN,
      "x-forwarded-host": new URL(options.origin ?? ORIGIN).host,
      ...(options.token ? { "x-evercode-account-token": options.token } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: await response.json() };
}

async function start(provider: Provider) {
  const { status, body } = await api("POST", "/accounts/oauth/start", {
    body: { provider },
  });
  expect(status).toBe(200);
  const url = new URL(body.url);
  return { url, query: url.searchParams, browserKey: body.browserKey };
}

/** The browser comes back from the provider, with no session key. */
async function comeBack(provider: Provider, params: Record<string, string>) {
  const url = `${base}/evercode/api/accounts/oauth/${provider}/callback`;
  const query = new URLSearchParams(params);
  const response =
    provider === "apple"
      ? await fetch(url, {
          method: "POST",
          body: query,
          headers: { origin: "https://appleid.apple.com" },
          redirect: "manual",
        })
      : await fetch(`${url}?${query}`, { redirect: "manual" });
  expect(response.status).toBe(303);
  const [page, ticket] = (response.headers.get("location") ?? "").split(
    "#sign-in=",
  );
  expect(page).toBe("/login");
  return ticket;
}

const claimsFor = (provider: Provider, nonce: string, claims: Claims) => ({
  iss: ISSUER[provider],
  aud: CLIENT_ID[provider],
  exp: Math.floor(Date.now() / 1000) + 600,
  nonce,
  email_verified: true,
  ...claims,
});

/** Go to the provider and back, up to the ticket. */
async function ticketFor(
  provider: Provider,
  claims: Claims,
  extra: Record<string, string> = {},
) {
  const { query, browserKey } = await start(provider);
  answerWith = () =>
    HttpResponse.json({
      id_token: idToken(claimsFor(provider, query.get("nonce") ?? "", claims)),
    });
  const ticket = await comeBack(provider, {
    code: "code-1",
    state: query.get("state") ?? "",
    ...extra,
  });
  return { ticket, browserKey };
}

const finish = (body: Record<string, unknown>) =>
  api("POST", "/accounts/oauth/finish", { body });

async function signIn(
  provider: Provider,
  claims: Claims,
  extra?: Record<string, string>,
) {
  return await finish(await ticketFor(provider, claims, extra));
}

const register = (email: string) =>
  api("POST", "/accounts/register", {
    body: { email, passphrase: "a long passphrase", ageConfirmed: true },
  });

describe("Google and Apple sign-in", () => {
  beforeAll(async () => {
    writeFileSync(
      join(stateDir, "apple.p8"),
      appleKey.privateKey.export({ type: "pkcs8", format: "pem" }),
    );
    writeFileSync(
      join(stateDir, "sign-in.env"),
      [
        `GOOGLE_CLIENT_ID=${CLIENT_ID.google}`,
        "GOOGLE_CLIENT_SECRET=google-secret",
        `APPLE_CLIENT_ID=${CLIENT_ID.apple}`,
        "APPLE_TEAM_ID=TEAM123456",
        "APPLE_KEY_ID=KEY1234567",
        "APPLE_PRIVATE_KEY_FILE=apple.p8",
      ].join("\n"),
    );
    vi.stubEnv("EVERCODE_STATE_DIR", stateDir);
    vi.stubEnv("EVERCODE_AUTH_RATE_LIMIT", "1000");
    const { createControlPlane, currentTotp } =
      await import("../../scripts/evercode-control-plane.mjs");
    totpNow = currentTotp;
    const handle = createControlPlane({
      backendUrl: "http://127.0.0.1:9",
      sessionKey: SESSION_KEY,
      projectRoot: stateDir,
    });
    front = createServer((req, res) => {
      void handle(req, res, new URL(req.url ?? "/", "http://127.0.0.1"));
    });
    await new Promise<void>((resolve) => {
      front.listen(0, "127.0.0.1", resolve);
    });
    base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    tokenRequests = [];
    const jwk = {
      ...rsa.publicKey.export({ format: "jwk" }),
      kid: "key-1",
      alg: "RS256",
    };
    const answer = async ({ request }: { request: Request }) => {
      tokenRequests.push(new URLSearchParams(await request.text()));
      return await answerWith();
    };
    const keys = () => HttpResponse.json({ keys: [jwk] });
    mswServer.use(
      http.all("http://127.0.0.1*", () => undefined),
      http.post("https://oauth2.googleapis.com/token", answer),
      http.get("https://www.googleapis.com/oauth2/v3/certs", keys),
      http.post("https://appleid.apple.com/auth/token", answer),
      http.get("https://appleid.apple.com/auth/keys", keys),
    );
  });

  afterAll(() => {
    front.close();
    vi.unstubAllEnvs();
    rmSync(stateDir, { recursive: true, force: true });
  });

  it("tells the page which sign-ins are set up", async () => {
    const { body } = await api("GET", "/accounts/oauth");
    expect(body).toEqual({ google: true, apple: true });
  });

  it("signs in with Google, and finds the same account from another browser", async () => {
    const { url, query, browserKey } = await start("google");
    expect(url.origin + url.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(Object.fromEntries(query)).toMatchObject({
      client_id: CLIENT_ID.google,
      redirect_uri: `${ORIGIN}/evercode/api/accounts/oauth/google/callback`,
      response_type: "code",
      scope: "openid email profile",
      code_challenge_method: "S256",
    });

    const person = { sub: "g-1", email: "Ada@Example.com", name: "Ada" };
    answerWith = () =>
      HttpResponse.json({
        id_token: idToken(
          claimsFor("google", query.get("nonce") ?? "", person),
        ),
      });
    const ticket = await comeBack("google", {
      code: "code-1",
      state: query.get("state") ?? "",
    });
    const first = await finish({ ticket, browserKey });

    expect(Object.fromEntries(tokenRequests[0])).toMatchObject({
      grant_type: "authorization_code",
      code: "code-1",
      client_id: CLIENT_ID.google,
      client_secret: "google-secret",
      redirect_uri: query.get("redirect_uri"),
    });
    expect(
      createHash("sha256")
        .update(tokenRequests[0].get("code_verifier") ?? "")
        .digest("base64url"),
    ).toBe(query.get("code_challenge"));

    expect(first.body.account).toMatchObject({
      email: "ada@example.com",
      name: "Ada",
      provider: "google",
    });
    const me = await api("GET", "/accounts/me", { token: first.body.token });
    expect(me.body.account.id).toBe(first.body.account.id);

    // The address at Google can change. The account does not.
    const again = await signIn("google", { ...person, email: "ada@new.com" });
    expect(again.body.account.id).toBe(first.body.account.id);
  });

  it("signs in with Apple, and keeps the name that Apple sends only once", async () => {
    const { query } = await start("apple");
    expect(Object.fromEntries(query)).toMatchObject({
      client_id: CLIENT_ID.apple,
      redirect_uri: `${ORIGIN}/evercode/api/accounts/oauth/apple/callback`,
      response_mode: "form_post",
      scope: "name email",
    });

    const person = {
      sub: "a-1",
      email: "x1@privaterelay.appleid.com",
      email_verified: "true",
    };
    const first = await signIn("apple", person, {
      user: JSON.stringify({
        name: { firstName: "Grace", lastName: "Hopper" },
      }),
    });
    expect(first.body.account).toMatchObject({
      email: person.email,
      name: "Grace Hopper",
      provider: "apple",
    });
    const again = await signIn("apple", person);
    expect(again.body.account).toEqual(first.body.account);

    const [head, body, signature] = (
      tokenRequests[0].get("client_secret") ?? ""
    ).split(".");
    expect(decode(head)).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(decode(body)).toMatchObject({
      iss: "TEAM123456",
      sub: CLIENT_ID.apple,
      aud: "https://appleid.apple.com",
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${head}.${body}`),
        { key: appleKey.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it.each([
    ["a stranger's signature", {}, strangerRsa.privateKey, /wrong signature/],
    ["another issuer", { iss: "https://evil.example" }, undefined, /issuer/],
    ["another app", { aud: "other-app" }, undefined, /another app/],
    ["an old date", { exp: 1 }, undefined, /expired/],
    ["another nonce", { nonce: "stolen" }, undefined, /another sign-in/],
    ["an unproven email", { email_verified: false }, undefined, /confirm/],
  ])("refuses a token with %s", async (_, change, key, message) => {
    const { query, browserKey } = await start("google");
    answerWith = () =>
      HttpResponse.json({
        id_token: idToken(
          claimsFor("google", query.get("nonce") ?? "", {
            sub: "g-bad",
            email: "bad@example.com",
            ...change,
          }),
          key,
        ),
      });
    const ticket = await comeBack("google", {
      code: "code-1",
      state: query.get("state") ?? "",
    });
    const result = await finish({ ticket, browserKey });
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(message);
  });

  it("accepts an answer once, and only in the browser that asked", async () => {
    const forged = await comeBack("google", {
      code: "code-1",
      state: "made-up",
    });
    expect((await finish({ ticket: forged })).body.error).toMatch(/too long/);

    const person = { sub: "g-2", email: "once@example.com" };
    const mine = await ticketFor("google", person);
    const stolen = await finish({ ticket: mine.ticket, browserKey: "guess" });
    expect(stolen.body.error).toMatch(/another tab/);
    expect((await finish(mine)).body.error).toMatch(/too long/);

    const used = await ticketFor("google", person);
    expect((await finish(used)).status).toBe(200);
    expect((await finish(used)).status).toBe(400);
  });

  it("reports what the provider says", async () => {
    const cancelled = await start("apple");
    const ticket = await comeBack("apple", {
      error: "user_cancelled_authorize",
      state: cancelled.query.get("state") ?? "",
    });
    expect(
      (await finish({ ticket, browserKey: cancelled.browserKey })).body.error,
    ).toBe("The Apple sign-in was cancelled.");

    const refused = await start("google");
    answerWith = () =>
      HttpResponse.json({ error: "invalid_client" }, { status: 401 });
    const second = await comeBack("google", {
      code: "code-1",
      state: refused.query.get("state") ?? "",
    });
    expect(
      (await finish({ ticket: second, browserKey: refused.browserKey })).body
        .error,
    ).toBe("Google refused the sign-in: invalid_client");
  });

  it("opens a passphrase account only after its passphrase, and then connects it", async () => {
    const email = "linus@example.com";
    const owner = await register(email);
    const person = { sub: "g-3", email };

    const mine = await ticketFor("google", person);
    expect((await finish(mine)).body).toMatchObject({ needs: "passphrase" });
    expect(
      (await finish({ ...mine, passphrase: "wrong passphrase" })).body,
    ).toMatchObject({ needs: "passphrase" });
    const linked = await finish({ ...mine, passphrase: "a long passphrase" });
    expect(linked.body.account.id).toBe(owner.body.account.id);

    const again = await signIn("google", person);
    expect(again.body.account.id).toBe(owner.body.account.id);
  });

  it("does not open a Google account with an Apple account of the same email", async () => {
    const email = "same@example.com";
    await signIn("google", { sub: "g-4", email });
    const other = await signIn("apple", { sub: "a-4", email });
    expect(other.status).toBe(400);
    expect(other.body.error).toMatch(/Continue with Google/);
  });

  it("asks for the two-factor code", async () => {
    const person = { sub: "g-5", email: "totp@example.com" };
    const { token } = (await signIn("google", person)).body;
    const { secret } = (await api("POST", "/accounts/2fa/setup", { token }))
      .body;
    await api("POST", "/accounts/2fa/enable", {
      token,
      body: { code: totpNow(secret) },
    });

    const mine = await ticketFor("google", person);
    expect((await finish(mine)).body).toMatchObject({ needs: "totp" });
    expect(
      (await finish({ ...mine, totp: totpNow(secret) })).body.token,
    ).toEqual(expect.any(String));
  });

  it("deletes a Google account without a passphrase, and lets the person start again", async () => {
    const person = { sub: "g-6", email: "leaving@example.com" };
    const first = (await signIn("google", person)).body;
    const removed = await api("POST", "/accounts/delete", {
      token: first.token,
      body: {},
    });
    expect(removed.body).toEqual({ deleted: true });
    const second = (await signIn("google", person)).body;
    expect(second.account.id).not.toBe(first.account.id);
  });

  it("gives an account from before these checks to its proven owner", async () => {
    const person = { sub: "g-7", email: "early@example.com" };
    const before = (await signIn("google", person)).body;
    const db = new DatabaseSync(join(stateDir, "evercode.db"));
    db.prepare("DELETE FROM identities WHERE account_id = ?").run(
      before.account.id,
    );
    db.close();

    const after = (await signIn("google", person)).body;
    expect(after.account.id).toBe(before.account.id);
    // Whoever was signed in to it by claiming the email is out.
    const old = await api("GET", "/accounts/me", { token: before.token });
    expect(old.status).toBe(401);
  });

  it("no longer trusts an email that only the browser claims", async () => {
    const claimed = await api("POST", "/accounts/oauth", {
      body: {
        email: "victim@example.com",
        provider: "google",
        deviceKey: "12345678",
      },
    });
    expect(claimed.status).toBe(404);
  });

  it("explains an address that the provider would refuse", async () => {
    const from = (provider: Provider, origin: string) =>
      api("POST", "/accounts/oauth/start", { body: { provider }, origin });
    expect((await from("google", "http://localhost:3000")).status).toBe(200);
    expect(
      (await from("google", "http://203.0.113.5:3000")).body.error,
    ).toMatch(/https:\/\/ with a domain, or on http:\/\/localhost/);
    expect((await from("apple", "http://localhost:3000")).body.error).toMatch(
      /only on https:\/\/ with a domain/,
    );
  });
});
