// @vitest-environment node
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Real checks for the encrypted SQLite store behind the control plane:
 * accounts, sessions and account state live in evercode.db. Rows are sealed
 * with AES-256-GCM, so the database file shows no emails, keys or comments.
 * Files stay private (0600/0700), expired sessions stop working, deleted
 * accounts leave no rows, and the store holds many accounts.
 */

const SESSION_KEY = "test-session-key";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-database-"));
const dbFile = join(stateDir, "evercode.db");

type Handle = Awaited<ReturnType<typeof buildHandle>>;

let ipCounter = 1;
function nextIp() {
  ipCounter += 1;
  return `198.51.100.${ipCounter}`;
}

async function call(
  handle: Handle,
  method: string,
  path: string,
  options: { body?: unknown; token?: string; ip?: string } = {},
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
    "x-real-ip": options.ip ?? nextIp(),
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

function dbBytes() {
  let text = "";
  for (const file of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) {
    if (existsSync(file)) text += readFileSync(file).toString("latin1");
  }
  return text;
}

describe("evercode encrypted database", () => {
  let handle: Handle;

  beforeAll(async () => {
    process.env.EVERCODE_STATE_DIR = stateDir;
    handle = await buildHandle();
  });

  afterAll(() => {
    rmSync(stateDir, { recursive: true, force: true });
    delete process.env.EVERCODE_STATE_DIR;
  });

  it("keeps API keys and user data encrypted in private files", async () => {
    const email = `vault-${Date.now()}@example.com`;
    const created = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: {
          email,
          name: "Vault Owner",
          passphrase: "vault-pass-123",
          ageConfirmed: true,
        },
      },
    );
    expect(created.status).toBe(200);
    const token = created.body.token as string;

    const apiKey = "sk-db-secret-value-123456";
    const saved = await call(handle, "POST", "/evercode/api/keys", {
      token,
      body: {
        provider: "ollama",
        apiKey,
        baseUrl: "http://127.0.0.1:9/v1",
        label: "Local test key",
      },
    });
    expect(saved.status).toBe(200);

    const rating = await call(handle, "POST", "/evercode/api/ratings", {
      body: {
        stars: 5,
        client: "browser-db-check",
        name: "Private Reviewer",
        comment: "private comment text here",
      },
    });
    expect(rating.status).toBe(200);

    // The database files hold no plain text secrets or personal data.
    const raw = dbBytes();
    expect(raw).not.toContain(apiKey);
    expect(raw).not.toContain(email);
    expect(raw).not.toContain("Vault Owner");
    expect(raw).not.toContain("vault-pass-123");
    expect(raw).not.toContain("private comment text here");
    expect(raw).not.toContain("Private Reviewer");

    // Files and folders stay private.
    expect(statSync(stateDir).mode & 0o777).toBe(0o700);
    expect(statSync(dbFile).mode & 0o777).toBe(0o600);
    expect(statSync(join(stateDir, "master.key")).mode & 0o777).toBe(0o600);

    // Rows are sealed, and sessions store only a hash of the token.
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String((row as { name: string }).name));
      expect(tables).toEqual(
        expect.arrayContaining(["accounts", "sessions", "account_state"]),
      );
      const rows = db
        .prepare("SELECT data FROM accounts WHERE id = ?")
        .all(created.body.account.id) as { data: string }[];
      expect(rows).toHaveLength(1);
      expect(rows[0].data.startsWith("v1:")).toBe(true);
      expect(rows[0].data).not.toContain(email);

      const sessionRows = db
        .prepare(
          "SELECT token_hash, account_id FROM sessions WHERE account_id = ?",
        )
        .all(created.body.account.id) as {
        token_hash: string;
        account_id: string;
      }[];
      expect(sessionRows).toHaveLength(1);
      expect(sessionRows[0].token_hash).toBe(
        createHash("sha256").update(token).digest("hex"),
      );

      const stateRows = db
        .prepare("SELECT data FROM account_state WHERE account_id = ?")
        .all(created.body.account.id) as { data: string }[];
      expect(stateRows).toHaveLength(1);
      expect(stateRows[0].data.startsWith("v1:")).toBe(true);
    } finally {
      db.close();
    }

    // A fresh server instance (same folder) still reads the sealed key back.
    const restarted = await buildHandle();
    const state = await call(restarted, "GET", "/evercode/api/state", {
      token,
    });
    expect(state.status).toBe(200);
    expect(state.body.providers).toHaveLength(1);
    expect(state.body.providers[0].label).toBe("Local test key");
    expect(JSON.stringify(state.body)).not.toContain(apiKey);
  });

  it("drops expired sessions and removes deleted accounts from every table", async () => {
    const email = `delete-${Date.now()}@example.com`;
    const created = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: { email, passphrase: "delete-pass-123", ageConfirmed: true },
      },
    );
    expect(created.status).toBe(200);
    const accountId = created.body.account.id as string;
    const token = created.body.token as string;

    const saved = await call(handle, "POST", "/evercode/api/keys", {
      token,
      body: {
        provider: "ollama",
        apiKey: "",
        baseUrl: "http://127.0.0.1:9/v1",
      },
    });
    expect(saved.status).toBe(200);

    // An expired session no longer works and its row is removed.
    const db = new DatabaseSync(dbFile);
    try {
      db.prepare("UPDATE sessions SET expires_at = ? WHERE account_id = ?").run(
        Date.now() - 1000,
        accountId,
      );
    } finally {
      db.close();
    }
    const expired = await call(handle, "GET", "/evercode/api/state", { token });
    expect(expired.status).toBe(401);

    const check = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const sessions = check
        .prepare("SELECT COUNT(*) AS count FROM sessions WHERE account_id = ?")
        .get(accountId) as { count: number };
      expect(Number(sessions.count)).toBe(0);
    } finally {
      check.close();
    }

    // Sign in again, then delete the account on request.
    const signedIn = await call(
      handle,
      "POST",
      "/evercode/api/accounts/login",
      {
        body: { email, passphrase: "delete-pass-123" },
      },
    );
    expect(signedIn.status).toBe(200);
    const removed = await call(
      handle,
      "POST",
      "/evercode/api/accounts/delete",
      {
        token: signedIn.body.token,
        body: { passphrase: "delete-pass-123" },
      },
    );
    expect(removed.status).toBe(200);
    expect(removed.body.deleted).toBe(true);

    const after = new DatabaseSync(dbFile, { readOnly: true });
    try {
      for (const table of ["accounts", "sessions", "account_state"]) {
        const column = table === "account_state" ? "account_id" : "id";
        const sql =
          table === "sessions"
            ? "SELECT COUNT(*) AS count FROM sessions WHERE account_id = ?"
            : `SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`;
        const row = after.prepare(sql).get(accountId) as { count: number };
        expect(Number(row.count)).toBe(0);
      }
    } finally {
      after.close();
    }
  });

  it("holds many accounts and keeps every lookup separate", async () => {
    const total = 120;
    const accounts: { email: string; token: string; id: string }[] = [];
    for (let i = 0; i < total; i += 1) {
      const email = `many-${Date.now()}-${i}@example.com`;
      const created = await call(
        handle,
        "POST",
        "/evercode/api/accounts/register",
        {
          body: { email, passphrase: "many-pass-123", ageConfirmed: true },
        },
      );
      expect(created.status).toBe(200);
      accounts.push({
        email,
        token: created.body.token,
        id: created.body.account.id,
      });
    }

    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const count = db
        .prepare(
          "SELECT COUNT(*) AS count FROM accounts WHERE id IN (SELECT id FROM accounts)",
        )
        .get() as { count: number };
      expect(Number(count.count)).toBeGreaterThanOrEqual(total);
    } finally {
      db.close();
    }

    // The first, a middle and the last account all read their own state.
    for (const index of [0, Math.floor(total / 2), total - 1]) {
      const account = accounts[index];
      const state = await call(handle, "GET", "/evercode/api/state", {
        token: account.token,
      });
      expect(state.status).toBe(200);
      expect(state.body.account.email).toBe(account.email);
      expect(state.body.providers).toHaveLength(0);
    }

    // A repeated email is still rejected by the database unique index.
    const duplicate = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        body: {
          email: accounts[0].email,
          passphrase: "many-pass-123",
          ageConfirmed: true,
        },
      },
    );
    expect(duplicate.status).toBe(400);
    expect(String(duplicate.body.error)).toMatch(/already exists/i);
  });
});
