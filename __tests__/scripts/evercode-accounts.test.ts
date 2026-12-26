// @vitest-environment node
import { Readable } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Real control-plane checks with a temporary state directory. These cover the
 * per-account isolation promise: two accounts have separate vaults, keys,
 * skills and runs, and one cannot read, use or delete the other's data.
 */

const SESSION_KEY = "test-session-key";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-accounts-"));

type Handle = Awaited<ReturnType<typeof buildHandle>>;

async function call(
  handle: Handle,
  method: string,
  path: string,
  options: { body?: unknown; token?: string; sessionKey?: string | null } = {},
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
    ...(options.sessionKey === null
      ? {}
      : {
          "x-session-api-key": options.sessionKey ?? SESSION_KEY,
          "x-real-ip": "198.51.100.7",
        }),
    ...(options.token ? { "x-evercode-account-token": options.token } : {}),
  };

  let status = 0;
  let payload = "";
  const res = {
    headersSent: false,
    writeHead(code: number) {
      status = code;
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
  return { status, body: payload ? JSON.parse(payload) : null };
}

async function buildHandle() {
  const mod = await import("../../scripts/evercode-control-plane.mjs");
  return mod.createControlPlane({
    backendUrl: "http://127.0.0.1:9",
    sessionKey: SESSION_KEY,
    projectRoot: stateDir,
  });
}

describe("evercode accounts and isolation", () => {
  let handle: Handle;

  beforeAll(async () => {
    process.env.EVERCODE_STATE_DIR = stateDir;
    handle = await buildHandle();
  });

  afterAll(() => {
    rmSync(stateDir, { recursive: true, force: true });
    delete process.env.EVERCODE_STATE_DIR;
  });

  it("requires an account token for private routes", async () => {
    const noToken = await call(handle, "GET", "/evercode/api/state");
    expect(noToken.status).toBe(401);
    expect(String(noToken.body.error)).toMatch(/Sign in/i);

    const noSession = await call(handle, "GET", "/evercode/api/state", {
      sessionKey: null,
    });
    expect(noSession.status).toBe(401);

    // Ratings stay public so the landing page can show the real average.
    const ratings = await call(handle, "GET", "/evercode/api/ratings", {
      sessionKey: null,
    });
    expect(ratings.status).toBe(200);
    expect(ratings.body.count).toBe(0);
  });

  it("registers, signs in and rejects a wrong passphrase", async () => {
    const email = `alice-${Date.now()}@example.com`;
    const created = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: {
          email,
          name: "Alice",
          passphrase: "correct-horse",
          ageConfirmed: true,
        },
      },
    );
    expect(created.status).toBe(200);
    expect(created.body.account.email).toBe(email);
    expect(typeof created.body.token).toBe("string");

    const duplicate = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: { email, passphrase: "correct-horse", ageConfirmed: true },
      },
    );
    expect(duplicate.status).toBe(400);
    expect(String(duplicate.body.error)).toMatch(/already exists/i);

    const wrong = await call(handle, "POST", "/evercode/api/accounts/login", {
      body: { email, passphrase: "wrong-passphrase" },
    });
    expect(wrong.status).toBe(400);
    expect(String(wrong.body.error)).toMatch(/wrong/i);

    const signedIn = await call(
      handle,
      "POST",
      "/evercode/api/accounts/login",
      {
        body: { email, passphrase: "correct-horse", ageConfirmed: true },
      },
    );
    expect(signedIn.status).toBe(200);
    expect(typeof signedIn.body.token).toBe("string");
  });

  it("keeps each account's keys, skills and activity private", async () => {
    const alice = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: {
          email: `a-${Date.now()}@example.com`,
          passphrase: "alice-pass-1",
          ageConfirmed: true,
        },
      },
    );
    const bob = await call(handle, "POST", "/evercode/api/accounts/register", {
      body: {
        email: `b-${Date.now()}@example.com`,
        passphrase: "bob-pass-123",
        ageConfirmed: true,
      },
    });
    const aliceToken = alice.body.token;
    const bobToken = bob.body.token;

    const saved = await call(handle, "POST", "/evercode/api/keys", {
      token: aliceToken,
      body: {
        provider: "custom",
        apiKey: "sk-alice-secret-key",
        model: "alice-model",
        baseUrl: "https://api.example.com/v1",
        label: "Alice key",
      },
    });
    expect(saved.status).toBe(200);
    const keyId = saved.body.provider.id;
    expect(JSON.stringify(saved.body)).not.toContain("sk-alice-secret-key");

    const aliceState = await call(handle, "GET", "/evercode/api/state", {
      token: aliceToken,
    });
    expect(aliceState.status).toBe(200);
    expect(aliceState.body.providers).toHaveLength(1);
    expect(aliceState.body.providers[0].label).toBe("Alice key");
    expect(aliceState.body.account.email).toContain("a-");

    const bobState = await call(handle, "GET", "/evercode/api/state", {
      token: bobToken,
    });
    expect(bobState.status).toBe(200);
    expect(bobState.body.providers).toHaveLength(0);
    expect(bobState.body.account.email).toContain("b-");
    expect(bobState.body.activity).toHaveLength(0);

    // Bob cannot delete Alice's key, even with its id.
    const bobDelete = await call(
      handle,
      "DELETE",
      `/evercode/api/keys/${keyId}`,
      {
        token: bobToken,
      },
    );
    expect(bobDelete.body.removed).toBe(false);
    const stillThere = await call(handle, "GET", "/evercode/api/state", {
      token: aliceToken,
    });
    expect(stillThere.body.providers).toHaveLength(1);

    // Alice can delete her own key.
    const aliceDelete = await call(
      handle,
      "DELETE",
      `/evercode/api/keys/${keyId}`,
      {
        token: aliceToken,
      },
    );
    expect(aliceDelete.body.removed).toBe(true);

    // Each account has its own sealed state row in the encrypted database.
    const db = new DatabaseSync(join(stateDir, "evercode.db"), {
      readOnly: true,
    });
    try {
      const rows = db
        .prepare(
          "SELECT account_id FROM account_state WHERE account_id IN (?, ?)",
        )
        .all(alice.body.account.id, bob.body.account.id);
      expect(rows).toHaveLength(2);
      const stored = db
        .prepare("SELECT data FROM account_state WHERE account_id = ?")
        .get(alice.body.account.id) as { data: string };
      expect(String(stored.data)).toMatch(/^v1:/);
      expect(String(stored.data)).not.toContain("sk-alice-secret-key");
    } finally {
      db.close();
    }

    // Exposes the real local and hosted provider choices.
    const catalog = aliceState.body.providerCatalog.map(
      (entry: { id: string }) => entry.id,
    );
    expect(catalog).toContain("ollama");
    expect(catalog).toContain("lmstudio");
    expect(catalog).toContain("llamacpp");
    expect(catalog.length).toBeGreaterThanOrEqual(20);
    expect(aliceState.body.limits.maxSwarmWorkers).toBeGreaterThanOrEqual(500);
  });

  it("never accepts a sign-up with an empty or invalid email", async () => {
    for (const email of ["", "   ", "not-an-email", "missing@domain"]) {
      const result = await call(
        handle,
        "POST",
        "/evercode/api/accounts/register",
        {
          body: { email, passphrase: "long-enough-pass", ageConfirmed: true },
        },
      );
      expect(result.status).toBe(400);
      expect(String(result.body.error)).toMatch(/email/i);
    }
  });

  it("saves a localhost server with no API key and lists the subagents", async () => {
    const id = Date.now();
    const account = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: {
          email: `local-${id}@example.com`,
          passphrase: "local-pass-123",
          ageConfirmed: true,
        },
      },
    );
    const token = account.body.token;

    const saved = await call(handle, "POST", "/evercode/api/keys", {
      token,
      body: { provider: "ollama", apiKey: "", label: "My Ollama" },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.provider.provider).toBe("ollama");
    expect(saved.body.provider.baseUrl).toBe("http://127.0.0.1:11434/v1");
    expect(saved.body.provider.hint).not.toBe("");

    const state = await call(handle, "GET", "/evercode/api/state", { token });
    expect(state.status).toBe(200);
    expect(state.body.subagents.length).toBeGreaterThanOrEqual(24);
    expect(state.body.swarmPresets.length).toBeGreaterThanOrEqual(6);
    expect(
      state.body.localProviders.map((entry: { id: string }) => entry.id),
    ).toEqual(expect.arrayContaining(["ollama", "lmstudio", "llamacpp"]));
    expect(state.body.providers).toHaveLength(1);
  });

  it("gives each guest a separate account", async () => {
    const first = await call(handle, "POST", "/evercode/api/accounts/guest");
    const second = await call(handle, "POST", "/evercode/api/accounts/guest");
    expect(first.status).toBe(200);
    expect(first.body.account.id).not.toBe(second.body.account.id);
    const state = await call(handle, "GET", "/evercode/api/state", {
      token: first.body.token,
    });
    expect(state.body.providers).toHaveLength(0);
    expect(state.body.loops).toHaveLength(0);
  });
});
