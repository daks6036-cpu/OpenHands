import { Readable } from "node:stream";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The module reads EVERCODE_STATE_DIR when it loads, so it is imported in
// beforeAll (after the temp state folder is set), not at the top of the file.
let currentTotp: (secret: string, stepOffset?: number) => string;

/**
 * Security checks for the smartoai.agents control plane: headers, rate
 * limits, age check, two-factor sign-in, account deletion, SSRF guard,
 * upload scan, key leak alerts and path redaction. Every call is real.
 */

const SESSION_KEY = "test-session-key";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-security-"));

type Handle = Awaited<ReturnType<typeof buildHandle>>;

async function call(
  handle: Handle,
  method: string,
  path: string,
  options: {
    body?: unknown;
    token?: string;
    ip?: string;
    sessionKey?: string | null;
  } = {},
) {
  const req = Readable.from(
    options.body === undefined
      ? []
      : [Buffer.from(JSON.stringify(options.body))],
  ) as unknown as {
    method: string;
    headers: Record<string, string>;
  };
  req.method = method;
  req.headers = {
    host: "example.test",
    "x-real-ip": options.ip ?? "203.0.113.5",
    ...(options.sessionKey === null
      ? {}
      : { "x-session-api-key": options.sessionKey ?? SESSION_KEY }),
    ...(options.token ? { "x-evercode-account-token": options.token } : {}),
  };

  let status = 0;
  let payload = "";
  const headers: Record<string, string> = {};
  const res = {
    headersSent: false,
    writeHead(code: number, extra: Record<string, string> = {}) {
      status = code;
      for (const [key, value] of Object.entries(extra)) {
        headers[key.toLowerCase()] = String(value);
      }
      this.headersSent = true;
      return this;
    },
    end(chunk?: Buffer | string) {
      payload = chunk ? chunk.toString() : "";
      return this;
    },
  };

  const url = new URL(`http://example.test${path}`);
  await handle(req as never, res as never, url);
  return { status, headers, body: payload ? JSON.parse(payload) : null };
}

async function buildHandle() {
  const mod = await import("../../scripts/evercode-control-plane.mjs");
  return mod.createControlPlane({
    backendUrl: "http://127.0.0.1:9",
    sessionKey: SESSION_KEY,
    projectRoot: stateDir,
  });
}

async function makeAccount(
  handle: Handle,
  ip: string,
  address = `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`,
) {
  const created = await call(
    handle,
    "POST",
    "/evercode/api/accounts/register",
    {
      ip,
      body: {
        email: address,
        name: "Test User",
        passphrase: "correct-horse-1",
        ageConfirmed: true,
      },
    },
  );
  expect(created.status).toBe(200);
  return {
    email: address,
    token: created.body.token as string,
    id: created.body.account.id as string,
  };
}

describe("evercode security hardening", () => {
  let handle: Handle;

  beforeAll(async () => {
    process.env.EVERCODE_STATE_DIR = stateDir;
    const mod = await import("../../scripts/evercode-control-plane.mjs");
    currentTotp = mod.currentTotp;
    handle = await mod.createControlPlane({
      backendUrl: "http://127.0.0.1:9",
      sessionKey: SESSION_KEY,
      projectRoot: stateDir,
    });
  });

  afterAll(() => {
    rmSync(stateDir, { recursive: true, force: true });
    delete process.env.EVERCODE_STATE_DIR;
  });

  it("sends security headers on API responses", async () => {
    const result = await call(handle, "GET", "/evercode/api/ratings", {
      ip: "203.0.113.1",
    });
    expect(result.status).toBe(200);
    expect(result.headers["x-content-type-options"]).toBe("nosniff");
    expect(result.headers["x-frame-options"]).toBe("DENY");
    expect(result.headers["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("needs an age confirmation to sign up", async () => {
    const ip = "203.0.113.2";
    const missing = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        ip,
        body: {
          email: `age-${Date.now()}@example.com`,
          passphrase: "long-enough-1",
        },
      },
    );
    expect(missing.status).toBe(400);
    expect(String(missing.body.error)).toMatch(/13/);
    const no = await call(handle, "POST", "/evercode/api/accounts/register", {
      ip,
      body: {
        email: `age-${Date.now()}-b@example.com`,
        passphrase: "long-enough-1",
        ageConfirmed: false,
      },
    });
    expect(no.status).toBe(400);
  });

  it("asks for a human check when Turnstile is on", async () => {
    process.env.TURNSTILE_SECRET_KEY = "test-secret";
    try {
      const result = await call(
        handle,
        "POST",
        "/evercode/api/accounts/register",
        {
          ip: "203.0.113.9",
          body: {
            email: `cap-${Date.now()}@example.com`,
            passphrase: "long-enough-1",
            ageConfirmed: true,
          },
        },
      );
      expect(result.status).toBe(400);
      expect(String(result.body.error)).toMatch(/human check/i);
    } finally {
      delete process.env.TURNSTILE_SECRET_KEY;
    }
  });

  it("turns on two-factor sign-in and needs the code at login", async () => {
    const ip = "203.0.113.3";
    const account = await makeAccount(handle, ip);
    const setup = await call(
      handle,
      "POST",
      "/evercode/api/accounts/2fa/setup",
      {
        ip,
        token: account.token,
      },
    );
    expect(setup.status).toBe(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]{16,}$/);
    expect(setup.body.otpauthUrl).toContain("otpauth://totp/");

    const enabled = await call(
      handle,
      "POST",
      "/evercode/api/accounts/2fa/enable",
      {
        ip,
        token: account.token,
        body: { code: currentTotp(setup.body.secret) },
      },
    );
    expect(enabled.status).toBe(200);
    expect(enabled.body.account.totpEnabled).toBe(true);

    const withoutCode = await call(
      handle,
      "POST",
      "/evercode/api/accounts/login",
      {
        ip,
        body: { email: account.email, passphrase: "correct-horse-1" },
      },
    );
    expect(withoutCode.status).toBe(400);
    expect(String(withoutCode.body.error)).toMatch(/authenticator|6-digit/i);

    const withCode = await call(
      handle,
      "POST",
      "/evercode/api/accounts/login",
      {
        ip,
        body: {
          email: account.email,
          passphrase: "correct-horse-1",
          totp: currentTotp(setup.body.secret),
        },
      },
    );
    expect(withCode.status).toBe(200);
    expect(typeof withCode.body.token).toBe("string");
  });

  it("locks login after too many wrong passphrases", async () => {
    const ip = "203.0.113.4";
    const account = await makeAccount(handle, ip);
    let last = null;
    for (let i = 0; i < 9; i += 1) {
      last = await call(handle, "POST", "/evercode/api/accounts/login", {
        ip,
        body: { email: account.email, passphrase: `wrong-pass-${i}` },
      });
    }
    expect(last?.status).toBe(400);
    expect(String(last?.body.error)).toMatch(/Too many wrong passphrases/i);
  });

  it("rate limits sign-in attempts per address", async () => {
    const ip = "203.0.113.50";
    let got429 = false;
    for (let i = 0; i < 45; i += 1) {
      const result = await call(
        handle,
        "POST",
        "/evercode/api/accounts/login",
        {
          ip,
          body: { email: "nobody@example.com", passphrase: "wrong-pass-1" },
        },
      );
      if (result.status === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  });

  it("signs out by ending the session token", async () => {
    const ip = "203.0.113.6";
    const account = await makeAccount(handle, ip);
    const before = await call(handle, "GET", "/evercode/api/state", {
      ip,
      token: account.token,
    });
    expect(before.status).toBe(200);
    const out = await call(handle, "POST", "/evercode/api/accounts/logout", {
      ip,
      token: account.token,
    });
    expect(out.status).toBe(200);
    const after = await call(handle, "GET", "/evercode/api/state", {
      ip,
      token: account.token,
    });
    expect(after.status).toBe(401);
  });

  it("deletes an account with its data on request", async () => {
    const ip = "203.0.113.7";
    const account = await makeAccount(handle, ip);
    const wrong = await call(handle, "POST", "/evercode/api/accounts/delete", {
      ip,
      token: account.token,
      body: { passphrase: "wrong-pass-1" },
    });
    expect(wrong.status).toBe(400);
    const removed = await call(
      handle,
      "POST",
      "/evercode/api/accounts/delete",
      {
        ip,
        token: account.token,
        body: { passphrase: "correct-horse-1" },
      },
    );
    expect(removed.status).toBe(200);
    expect(removed.body.deleted).toBe(true);
    const after = await call(handle, "GET", "/evercode/api/state", {
      ip,
      token: account.token,
    });
    expect(after.status).toBe(401);
  });

  it("blocks private URLs for hosted providers but allows localhost providers", async () => {
    const ip = "203.0.113.8";
    const account = await makeAccount(handle, ip);
    const blocked = await call(handle, "POST", "/evercode/api/keys", {
      ip,
      token: account.token,
      body: {
        provider: "custom",
        apiKey: "sk-test-key-1234567890",
        baseUrl: "http://127.0.0.1:9/v1",
      },
    });
    expect(blocked.status).toBe(400);
    expect(String(blocked.body.error)).toMatch(/Private|localhost/i);

    const local = await call(handle, "POST", "/evercode/api/keys", {
      ip,
      token: account.token,
      body: {
        provider: "ollama",
        apiKey: "",
        baseUrl: "http://127.0.0.1:9/v1",
      },
    });
    expect(local.status).toBe(200);
  });

  it("blocks script and active HTML in skill uploads", async () => {
    const ip = "203.0.113.9";
    const account = await makeAccount(handle, ip);
    const bad = await call(handle, "POST", "/evercode/api/skills", {
      ip,
      token: account.token,
      body: {
        name: "bad-skill",
        filename: "SKILL.md",
        content: "# Bad\n<script>alert(1)</script>",
      },
    });
    expect(bad.status).toBe(400);
    expect(String(bad.body.error)).toMatch(/script|unsafe|private key/i);

    const wrongType = await call(handle, "POST", "/evercode/api/skills", {
      ip,
      token: account.token,
      body: {
        name: "bad-ext",
        filename: "evil.html",
        content: "# hello",
      },
    });
    expect(wrongType.status).toBe(400);
  });

  it("warns when a saved key is found in plain text and can switch alerts off", async () => {
    const ip = "203.0.113.10";
    const account = await makeAccount(handle, ip);
    const repoDir = join(stateDir, "accounts", account.id, "repos");
    mkdirSync(repoDir, { recursive: true });
    const key = "local-leak-key-12345678";
    writeFileSync(join(repoDir, "config.txt"), `apiKey=${key}\n`);

    const saved = await call(handle, "POST", "/evercode/api/keys", {
      ip,
      token: account.token,
      body: {
        provider: "ollama",
        apiKey: key,
        baseUrl: "http://127.0.0.1:9/v1",
      },
    });
    expect(saved.status).toBe(200);

    const alerts = await call(handle, "GET", "/evercode/api/alerts", {
      ip,
      token: account.token,
    });
    expect(alerts.status).toBe(200);
    expect(
      alerts.body.alerts.some((entry: { title: string }) =>
        /leak warning/i.test(entry.title),
      ),
    ).toBe(true);

    const off = await call(handle, "POST", "/evercode/api/alerts", {
      ip,
      token: account.token,
      body: { keyLeakAlerts: false },
    });
    expect(off.status).toBe(200);
    expect(off.body.settings.keyLeakAlerts).toBe(false);

    const savedAgain = await call(handle, "POST", "/evercode/api/keys", {
      ip,
      token: account.token,
      body: {
        provider: "ollama",
        apiKey: key,
        baseUrl: "http://127.0.0.1:9/v1",
      },
    });
    expect(savedAgain.status).toBe(200);
    const after = await call(handle, "GET", "/evercode/api/alerts", {
      ip,
      token: account.token,
    });
    expect(after.body.alerts).toHaveLength(1);
  });

  it("hides the real home folder in paths and lists the new limits", async () => {
    const ip = "203.0.113.11";
    const account = await makeAccount(handle, ip);
    const state = await call(handle, "GET", "/evercode/api/state", {
      ip,
      token: account.token,
    });
    expect(state.status).toBe(200);
    expect(typeof state.body.paths.state).toBe("string");
    expect(JSON.stringify(state.body.paths)).not.toContain(homedir());
    expect(state.body.limits.maxActiveSwarms).toBeGreaterThan(0);
    expect(state.body.limits.maxLoopRunsPerDay).toBeGreaterThan(0);
    expect(state.body.alerts.keyLeakAlerts).toBe(true);
  });
});
