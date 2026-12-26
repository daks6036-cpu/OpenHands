// @vitest-environment node
import { Readable } from "node:stream";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The old version kept accounts in accounts.json and one JSON state file per
 * account. On first start the control plane moves all of it into the sealed
 * SQLite database, keeps sign-in sessions and data, and renames the old files
 * to *.migrated so no plain text copy stays behind.
 */

const SESSION_KEY = "test-session-key";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-migration-"));
const accountId = "11111111-2222-4333-8444-555555555555";
const email = "legacy@example.com";
const passphrase = "legacy-pass-123";
const validToken = "legacy-session-token-abc";
const expiredToken = "expired-legacy-token-xyz";
const salt = randomBytes(16).toString("hex");
const passHash = scryptSync(passphrase, salt, 32).toString("hex");

type Handle = Awaited<ReturnType<typeof buildHandle>>;

async function call(
  handle: Handle,
  method: string,
  path: string,
  options: { body?: unknown; token?: string } = {},
) {
  const req = Readable.from(
    options.body === undefined
      ? []
      : [Buffer.from(JSON.stringify(options.body))],
  ) as unknown as { method: string; headers: Record<string, string> };
  req.method = method;
  req.headers = {
    host: "example.test",
    "x-session-api-key": SESSION_KEY,
    "x-real-ip": "203.0.113.77",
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

describe("evercode legacy file migration", () => {
  let handle: Handle;

  beforeAll(async () => {
    // Old account file with one live session and one expired session.
    writeFileSync(
      join(stateDir, "accounts.json"),
      JSON.stringify({
        accounts: [
          {
            id: accountId,
            email,
            name: "Legacy User",
            provider: "email",
            salt,
            passHash,
            ageConfirmedAt: "2026-01-01T00:00:00.000Z",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        sessions: [
          {
            tokenHash: createHash("sha256").update(validToken).digest("hex"),
            accountId,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          },
          {
            tokenHash: createHash("sha256").update(expiredToken).digest("hex"),
            accountId,
            expiresAt: new Date(Date.now() - 60_000).toISOString(),
          },
        ],
      }),
    );
    // Old shared state with a real rating.
    writeFileSync(
      join(stateDir, "state.json"),
      JSON.stringify({
        version: 1,
        ratings: [
          {
            id: "r1",
            client: "legacy-browser-1",
            stars: 4,
            comment: "Old rating",
            name: "Old User",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        alerts: { keyLeakAlerts: false, keyLimitAlerts: true },
      }),
    );
    // Old per-account state with one activity entry.
    mkdirSync(join(stateDir, "accounts"), { recursive: true });
    writeFileSync(
      join(stateDir, "accounts", `${accountId}.json`),
      JSON.stringify({
        version: 1,
        providers: [],
        skills: [],
        activity: [
          {
            id: "a1",
            at: "2026-01-01T00:00:00.000Z",
            kind: "key",
            title: "Legacy activity",
            detail: "from old file",
            status: "done",
          },
        ],
        loops: [],
        swarms: [],
        ratings: [],
        mcpServers: {},
        alerts: { keyLeakAlerts: false, keyLimitAlerts: true },
      }),
    );

    process.env.EVERCODE_STATE_DIR = stateDir;
    handle = await buildHandle();
  });

  afterAll(() => {
    rmSync(stateDir, { recursive: true, force: true });
    delete process.env.EVERCODE_STATE_DIR;
  });

  it("keeps legacy accounts, sessions and data after the move", async () => {
    const state = await call(handle, "GET", "/evercode/api/state", {
      token: validToken,
    });
    expect(state.status).toBe(200);
    expect(state.body.account.id).toBe(accountId);
    expect(state.body.account.email).toBe(email);
    expect(state.body.activity[0].title).toBe("Legacy activity");
    expect(state.body.alerts.keyLeakAlerts).toBe(false);

    // Passphrase sign-in still works.
    const login = await call(handle, "POST", "/evercode/api/accounts/login", {
      body: { email, passphrase },
    });
    expect(login.status).toBe(200);
    expect(login.body.account.email).toBe(email);

    // The shared rating survived too.
    const ratings = await call(handle, "GET", "/evercode/api/ratings");
    expect(ratings.status).toBe(200);
    expect(ratings.body.count).toBe(1);
    expect(ratings.body.average).toBe(4);

    // The expired legacy session was not brought over.
    const expired = await call(handle, "GET", "/evercode/api/state", {
      token: expiredToken,
    });
    expect(expired.status).toBe(401);
  });

  it("moves old plain files aside and seals the copied rows", async () => {
    const dbFile = join(stateDir, "evercode.db");
    expect(existsSync(dbFile)).toBe(true);
    for (const oldFile of [
      join(stateDir, "accounts.json"),
      join(stateDir, "state.json"),
      join(stateDir, "accounts", `${accountId}.json`),
    ]) {
      expect(existsSync(oldFile)).toBe(false);
      expect(existsSync(`${oldFile}.migrated`)).toBe(true);
    }

    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const accountRow = db
        .prepare("SELECT email_hash, data FROM accounts WHERE id = ?")
        .get(accountId) as { email_hash: string; data: string };
      expect(accountRow.data.startsWith("v1:")).toBe(true);
      expect(accountRow.data).not.toContain(email);
      expect(accountRow.email_hash).not.toContain(email);

      const stateRow = db
        .prepare("SELECT data FROM account_state WHERE account_id = ?")
        .get(accountId) as { data: string };
      expect(stateRow.data.startsWith("v1:")).toBe(true);
      expect(stateRow.data).not.toContain("Legacy activity");
    } finally {
      db.close();
    }
  });
});
