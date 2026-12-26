/**
 * smartoai.agents control plane.
 *
 * Server-side API mounted by scripts/serve-static-preview.mjs under
 * `/evercode/api`. It holds the parts that need a real machine:
 *
 * - provider key vault, encrypted at rest with a local master key;
 * - model routing: probe every stored provider, pick the first that answers,
 *   apply it to the Agent Server, and fail over to the next one;
 * - the free model: install it on this server, so no API key is needed;
 * - MCP connectors: install many at once, enable/disable, test the real
 *   handshake through the Agent Server (`POST /api/mcp/test`);
 * - skills: store an uploaded skill file and list it;
 * - Git: real clone and real push with the stored GitHub token;
 * - swarm: create several real Agent Server conversations and combine their
 *   final answers;
 * - 24/7 loops: a server-side timer that keeps starting real runs and writes
 *   an activity log the app can read.
 *
 * Nothing here pretends: every action either reaches the Agent Server, a
 * provider API, git, or the disk, or it reports the error.
 */

import { spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, existsSync, realpathSync, statSync } from "node:fs";
import {
  chmod,
  readFile,
  writeFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inflateRawSync } from "node:zlib";

import {
  createLocalModel,
  LOCAL_MODEL_NAME,
  localModelPort,
} from "./evercode-local-model.mjs";
import {
  createLoopEngine,
  loopGoalWithHistory,
  loopRunPrompt,
} from "./evercode-loops.mjs";
import { createSignIn, loadSignInConfig } from "./evercode-sign-in.mjs";

const STATE_VERSION = 1;
/** Hard cap on real agent runs in one swarm. Each worker is a full run. */
const MAX_SWARM_WORKERS = 500;
/** How many worker conversations are created at the same time. */
const SWARM_CREATE_CONCURRENCY = 4;
/** Longest a saved account session stays valid. */
const ACCOUNT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Most agents one scheduled loop may deploy at once. */
const MAX_LOOP_WORKERS = 50;
const LOOP_MIN_INTERVAL_MINUTES = 1;
const ACTIVITY_LIMIT = 300;
const PROBE_TTL_MS = 60_000;
const envInt = (name, fallback) => {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};
/** Free-only mode blocks paid providers so a test run can never cost money. */
const FREE_ONLY = /^(1|true|yes|on)$/i.test(
  String(process.env.EVERCODE_FREE_ONLY ?? ""),
);
/** Security limits. Every limit is enforced on the server, never only in UI. */
const AUTH_RATE_LIMIT = envInt("EVERCODE_AUTH_RATE_LIMIT", 60);
const AUTH_RATE_WINDOW_MS = 15 * 60_000;
const LOGIN_FAILURE_LIMIT = 8;
const LOGIN_LOCK_MS = 15 * 60_000;
// Raised defaults: the server handles many more reads per minute now. Each
// limit can be tuned with an EVERCODE_* env variable without a code change.
const API_RATE_LIMIT = envInt("EVERCODE_API_RATE_LIMIT", 1800);
const API_RATE_WINDOW_MS = 60_000;
const AI_RATE_LIMIT = envInt("EVERCODE_AI_RATE_LIMIT", 60);
const AI_RATE_WINDOW_MS = 60_000;
const UPLOAD_RATE_LIMIT = envInt("EVERCODE_UPLOAD_RATE_LIMIT", 120);
const UPLOAD_RATE_WINDOW_MS = 60_000;
/** Zip and upload checks. Every cap keeps memory and disk use bounded. */
const MAX_ZIP_UPLOAD_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_UNPACKED_BYTES = 150 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 8000;
const MAX_ZIP_RATIO = 200;
const MAX_ACTIVE_SWARMS = 2;
const MAX_ACTIVE_LOOPS = 3;
const MAX_LOOP_RUNS_PER_DAY = envInt("EVERCODE_LOOP_RUNS_PER_DAY", 200);
const MAX_LOOP_FAILURES = 5;
/** A run without a result after this long is stopped, so its loop can go on. */
const LOOP_RUN_TIMEOUT_MS =
  envInt("EVERCODE_LOOP_RUN_TIMEOUT_MINUTES", 120) * 60_000;
const LOOP_POLL_MS = envInt("EVERCODE_LOOP_POLL_MS", 10_000);
const MAX_SKILL_BYTES = 512 * 1024;
const MIN_AGE_YEARS = 13;
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-resource-policy": "same-origin",
  "x-permitted-cross-domain-policies": "none",
  // DNS protection: the browser never prefetches or resolves other hosts.
  "x-dns-prefetch-control": "off",
};

const FREE_MODEL_ID = "free-model";
/** A model on a slow computer reads the instructions of the agent for minutes. */
const LOCAL_MODEL_TIMEOUT_SECONDS = 3600;
const LOCAL_MODEL_MAX_ANSWER_TOKENS = 4096;

export const PROVIDER_CATALOG = [
  {
    id: "openai",
    label: "OpenAI",
    model: "gpt-4.1",
    baseUrl: "https://api.openai.com/v1",
    probe: "openai",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    model: "claude-sonnet-4-5",
    baseUrl: "https://api.anthropic.com",
    probe: "anthropic",
  },
  {
    id: "gemini",
    label: "Google Gemini",
    model: "gemini-2.5-pro",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    probe: "gemini",
  },
  {
    id: "groq",
    label: "Groq",
    model: "llama-3.3-70b-versatile",
    baseUrl: "https://api.groq.com/openai/v1",
    probe: "openai",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    model: "anthropic/claude-sonnet-4.5",
    baseUrl: "https://openrouter.ai/api/v1",
    probe: "openrouter",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    model: "deepseek-chat",
    baseUrl: "https://api.deepseek.com/v1",
    probe: "openai",
  },
  {
    id: "mistral",
    label: "Mistral",
    model: "mistral-large-latest",
    baseUrl: "https://api.mistral.ai/v1",
    probe: "openai",
  },
  {
    id: "xai",
    label: "xAI",
    model: "grok-4",
    baseUrl: "https://api.x.ai/v1",
    probe: "openai",
  },
  {
    id: "together",
    label: "Together AI",
    model: "Qwen/Qwen3-Coder-480B-A35B-Instruct",
    baseUrl: "https://api.together.xyz/v1",
    probe: "openai",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    model: "gpt-oss-120b",
    baseUrl: "https://api.cerebras.ai/v1",
    probe: "openai",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    model: "accounts/fireworks/models/deepseek-v3",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    probe: "openai",
  },
  {
    id: "nebius",
    label: "Nebius AI Studio",
    model: "deepseek-ai/DeepSeek-V3",
    baseUrl: "https://api.studio.nebius.ai/v1",
    probe: "openai",
  },
  {
    id: "sambanova",
    label: "SambaNova",
    model: "Meta-Llama-3.3-70B-Instruct",
    baseUrl: "https://api.sambanova.ai/v1",
    probe: "openai",
  },
  {
    id: "novita",
    label: "Novita AI",
    model: "deepseek/deepseek-v3.1",
    baseUrl: "https://api.novita.ai/v3/openai",
    probe: "openai",
  },
  {
    id: "moonshot",
    label: "Moonshot (Kimi)",
    model: "kimi-k2-0905-preview",
    baseUrl: "https://api.moonshot.ai/v1",
    probe: "openai",
  },
  {
    id: "deepinfra",
    label: "DeepInfra",
    model: "deepseek-ai/DeepSeek-V3",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    probe: "openai",
  },
  {
    id: "huggingface",
    label: "Hugging Face Router",
    model: "Qwen/Qwen3-Coder-480B-A35B-Instruct",
    baseUrl: "https://router.huggingface.co/v1",
    probe: "openai",
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    model: "meta/llama-3.3-70b-instruct",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    probe: "openai",
  },
  {
    id: "ollama",
    label: "Ollama (localhost)",
    model: "qwen2.5-coder:7b",
    baseUrl: "http://127.0.0.1:11434/v1",
    probe: "openai",
    local: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio (localhost)",
    model: "local-model",
    baseUrl: "http://127.0.0.1:1234/v1",
    probe: "openai",
    local: true,
  },
  {
    id: "llamacpp",
    label: "llama.cpp server (localhost)",
    model: "local-model",
    baseUrl: "http://127.0.0.1:8080/v1",
    probe: "openai",
    local: true,
  },
  {
    id: FREE_MODEL_ID,
    label: "Free model on this server",
    model: LOCAL_MODEL_NAME,
    baseUrl: `http://127.0.0.1:${localModelPort()}/v1`,
    probe: "openai",
    local: true,
    // The app installs it (scripts/evercode-local-model.mjs); nobody types a key.
    managed: true,
  },
  {
    id: "github",
    label: "GitHub token",
    model: "",
    baseUrl: "https://api.github.com",
    probe: "github",
  },
  {
    id: "custom",
    label: "Any OpenAI-compatible",
    model: "",
    baseUrl: "",
    probe: "openai",
  },
];

/**
 * Other AI coding agents that can be added as MCP tools. Each entry is a real
 * stdio server command: a built-in subcommand or a public npm wrapper that
 * runs the agent CLI. It only works when that CLI is installed and signed in
 * on this server, and the install runs a real handshake to prove it.
 */
export const AI_AGENT_CONNECTORS = [
  {
    id: "claude-code",
    key: "claude_code",
    label: "Claude Code",
    binary: "claude",
    description:
      "Claude Code's own MCP server (`claude mcp serve`). Exposes its file, edit and shell tools to this agent. Needs the claude CLI on this server.",
    server: {
      transport: "stdio",
      command: "claude",
      args: ["mcp", "serve"],
      description: "Claude Code CLI as an MCP server",
    },
  },
  {
    id: "claude-code-wrapper",
    key: "claude_code_wrapper",
    label: "Claude Code (mcp-agents wrapper)",
    binary: "npx",
    description:
      "Runs Claude Code through the mcp-agents wrapper (`npx -y mcp-agents --provider claude`). Needs the claude CLI and Node.js.",
    server: {
      transport: "stdio",
      command: "npx",
      args: ["-y", "mcp-agents", "--provider", "claude"],
      description: "Claude Code through the mcp-agents wrapper",
    },
  },
  {
    id: "codex-wrapper",
    key: "codex",
    label: "Codex (mcp-agents wrapper)",
    binary: "npx",
    description:
      "Runs the OpenAI Codex CLI through `npx -y mcp-agents --provider codex`. OpenAI removed the built-in `codex mcp-server`, so a wrapper is the supported route. Needs the codex CLI and Node.js.",
    server: {
      transport: "stdio",
      command: "npx",
      args: ["-y", "mcp-agents", "--provider", "codex"],
      description: "Codex CLI through the mcp-agents wrapper",
    },
  },
  {
    id: "codex-bridge",
    key: "codex_bridge",
    label: "Codex (codex-mcp-bridge)",
    binary: "npx",
    description:
      "Alternative Codex wrapper: `npx -y codex-mcp-bridge`. Exposes codex exec as MCP tools. Needs the codex CLI and Node.js.",
    server: {
      transport: "stdio",
      command: "npx",
      args: ["-y", "codex-mcp-bridge"],
      description: "Codex CLI through codex-mcp-bridge",
    },
  },
];

const STATE_DIR = process.env.EVERCODE_STATE_DIR
  ? resolve(process.env.EVERCODE_STATE_DIR)
  : join(homedir(), ".evercode");
const DB_FILE = join(STATE_DIR, "evercode.db");
const LEGACY_STATE_FILE = join(STATE_DIR, "state.json");
const LEGACY_ACCOUNTS_FILE = join(STATE_DIR, "accounts.json");
const ACCOUNTS_DIR = join(STATE_DIR, "accounts");
const ROOT_ACCOUNT = "__root__";
const MASTER_KEY_FILE = join(STATE_DIR, "master.key");
const SKILLS_DIR = join(STATE_DIR, "skills");
// The Agent Server loads personal skills from these two folders. A skill is
// only real when its SKILL.md sits in one of them, so uploads write here too.
const SKILL_LOAD_DIRS = [
  join(homedir(), ".agents", "skills"),
  join(
    process.env.OH_PERSISTENCE_DIR
      ? resolve(process.env.OH_PERSISTENCE_DIR)
      : join(homedir(), ".openhands"),
    "skills",
  ),
];
const REPO_DIR = join(STATE_DIR, "repos");

const text = (value) => (typeof value === "string" ? value.trim() : "");
const mask = (value) =>
  value.length <= 8
    ? "•".repeat(value.length)
    : `${value.slice(0, 4)}…${value.slice(-4)}`;

let masterKey = null;
/** Per-account state cache. Each account has its own sealed file. */
const stateCache = new Map();
/** Which account the current async work belongs to. */
const accountStore = new AsyncLocalStorage();
const probeCache = new Map();
/** Short response cache for the public ratings read, cleared on every write. */
let ratingsCache = null;
const swarmRuns = new Map();

function currentAccount() {
  return accountStore.getStore() ?? ROOT_ACCOUNT;
}

function isRootAccount(accountId = currentAccount()) {
  return accountId === ROOT_ACCOUNT;
}

function repoRoot() {
  const accountId = currentAccount();
  return isRootAccount(accountId)
    ? REPO_DIR
    : join(ACCOUNTS_DIR, accountId, "repos");
}

function skillsRoot() {
  const accountId = currentAccount();
  return isRootAccount(accountId)
    ? SKILLS_DIR
    : join(ACCOUNTS_DIR, accountId, "skills");
}

/** A key that only opens the vault of one account. */
function accountScopedKey(baseKey, accountId = currentAccount()) {
  if (isRootAccount(accountId)) return baseKey;
  return Buffer.from(
    hkdfSync(
      "sha256",
      baseKey,
      Buffer.from(accountId, "utf8"),
      Buffer.from("evercode-account-vault-v1", "utf8"),
      32,
    ),
  );
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

async function loadMasterKey() {
  if (masterKey) return masterKey;
  ensureDir(STATE_DIR);
  if (existsSync(MASTER_KEY_FILE)) {
    masterKey = Buffer.from(
      (await readFile(MASTER_KEY_FILE, "utf8")).trim(),
      "base64",
    );
    if (masterKey.length !== 32)
      throw new Error("The local master key is damaged.");
    await chmod(MASTER_KEY_FILE, 0o600).catch(() => undefined);
    return masterKey;
  }
  const key = randomBytes(32);
  await writeFile(MASTER_KEY_FILE, key.toString("base64"), { mode: 0o600 });
  await chmod(MASTER_KEY_FILE, 0o600);
  masterKey = key;
  return key;
}

async function seal(plain) {
  const key = accountScopedKey(await loadMasterKey());
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    body.toString("base64"),
  ].join(".");
}

async function open(sealed) {
  const key = accountScopedKey(await loadMasterKey());
  const [iv, tag, body] = String(sealed).split(".");
  if (!iv || !tag || !body) throw new Error("Stored secret is damaged.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function emptyState() {
  return {
    version: STATE_VERSION,
    providers: [],
    skills: [],
    activity: [],
    loops: [],
    swarms: [],
    // Real user ratings. Starts empty on purpose: nothing is seeded.
    ratings: [],
    // Uploaded connectors, sealed, so they can be re-installed after a restart.
    mcpServers: {},
    // Alert switches. Users can turn the API key alerts off here.
    alerts: { keyLeakAlerts: true, keyLimitAlerts: true },
  };
}

async function recordAlert(entry) {
  const state = await loadState();
  if (entry.kind === "keyLeak" && state.alerts?.keyLeakAlerts === false) return;
  if (entry.kind === "keyLimit" && state.alerts?.keyLimitAlerts === false)
    return;
  await appendActivity({
    ...entry,
    kind: "alert",
    alertKind: entry.kind,
    status: "warning",
  });
}

/** Seal a whole account record or account state, bound to its account id. */
async function sealBlob(plain, accountId) {
  const key = accountScopedKey(await loadMasterKey(), accountId);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`evercode-blob-v1:${accountId}`, "utf8"));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const parts = [
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    body.toString("base64"),
  ];
  return `v1:${parts.join(".")}`;
}

async function openBlob(sealed, accountId) {
  const value = String(sealed);
  if (!value.startsWith("v1:"))
    throw new Error("Stored secret has an unknown format.");
  const key = accountScopedKey(await loadMasterKey(), accountId);
  const [iv, tag, body] = value.slice(3).split(".");
  if (!iv || !tag || !body) throw new Error("Stored secret is damaged.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64"),
  );
  decipher.setAAD(Buffer.from(`evercode-blob-v1:${accountId}`, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/* ------------------------------------------------------------------ */
/* Storage: one SQLite database for accounts, sessions and account    */
/* data. Every row is sealed with AES-256-GCM under a key derived from */
/* the local master key and the account id. The database alone shows   */
/* no emails, no keys and no user data.                                 */
/* ------------------------------------------------------------------ */

let dbHandle = null;
let dbInitPromise = null;
/** Prepared statements are reused, so hot reads do not parse SQL each time. */
const statementCache = new Map();
function prepared(db, sql) {
  const key = `${db}:${sql}`;
  let statement = statementCache.get(key);
  if (!statement) {
    statement = db.prepare(sql);
    statementCache.set(key, statement);
  }
  return statement;
}

async function lockFileMode(file) {
  await chmod(file, 0o600).catch(() => undefined);
}

async function openDb() {
  if (dbHandle) return dbHandle;
  if (!dbInitPromise) {
    dbInitPromise = initDb().catch((cause) => {
      dbInitPromise = null;
      throw cause;
    });
  }
  return await dbInitPromise;
}

async function initDb() {
  ensureDir(STATE_DIR);
  await chmod(STATE_DIR, 0o700).catch(() => undefined);
  await loadMasterKey();
  const db = new DatabaseSync(DB_FILE);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        email_hash TEXT NOT NULL UNIQUE,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS identities (
        identity_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
      CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS accounts_created ON accounts(created_at);
      CREATE TABLE IF NOT EXISTS account_state (
        account_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS account_state_updated ON account_state(updated_at);
    `);
    // Housekeeping on start: expired sessions and free pages are removed.
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
    db.exec("PRAGMA optimize");
  } catch (cause) {
    db.close();
    throw cause;
  }
  await lockFileMode(DB_FILE);
  await lockFileMode(`${DB_FILE}-wal`);
  await lockFileMode(`${DB_FILE}-shm`);
  try {
    await migrateLegacyFiles(db);
  } catch (cause) {
    console.error(`[evercode] database migration failed: ${cause.message}`);
  }
  dbHandle = db;
  return db;
}

async function emailHashFor(email) {
  const key = await loadMasterKey();
  return createHmac("sha256", key)
    .update(`evercode-email:${String(email).toLowerCase()}`)
    .digest("hex");
}

/** Bring accounts.json and per-account state files into the database once. */
async function migrateLegacyFiles(db) {
  const done = db
    .prepare("SELECT value FROM meta WHERE key = 'legacy_migrated'")
    .get();
  if (done) return;
  let failed = false;

  if (existsSync(LEGACY_ACCOUNTS_FILE)) {
    try {
      const raw = JSON.parse(await readFile(LEGACY_ACCOUNTS_FILE, "utf8"));
      const insertAccountRow = db.prepare(
        "INSERT OR IGNORE INTO accounts (id, email_hash, data, created_at) VALUES (?, ?, ?, ?)",
      );
      for (const account of raw.accounts ?? []) {
        if (!account?.id || !account?.email) continue;
        const sealed = await sealBlob(JSON.stringify(account), account.id);
        insertAccountRow.run(
          account.id,
          await emailHashFor(account.email),
          sealed,
          account.createdAt ?? new Date().toISOString(),
        );
      }
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
      const insertSessionRow = db.prepare(
        "INSERT OR IGNORE INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      );
      for (const session of raw.sessions ?? []) {
        const expires = new Date(session?.expiresAt ?? 0).getTime();
        if (!session?.tokenHash || !session?.accountId) continue;
        if (!Number.isFinite(expires) || expires <= Date.now()) continue;
        insertSessionRow.run(
          session.tokenHash,
          session.accountId,
          expires,
          Date.now(),
        );
      }
      await lockFileMode(LEGACY_ACCOUNTS_FILE);
      await rename(
        LEGACY_ACCOUNTS_FILE,
        `${LEGACY_ACCOUNTS_FILE}.migrated`,
      ).catch(() => undefined);
    } catch (cause) {
      failed = true;
      console.error(
        `[evercode] could not migrate accounts.json: ${cause.message}`,
      );
    }
  }

  const migrateStateFile = async (accountId, file) => {
    if (!existsSync(file)) return;
    try {
      const existing = db
        .prepare("SELECT 1 AS found FROM account_state WHERE account_id = ?")
        .get(accountId);
      if (!existing) {
        const rawText = await readFile(file, "utf8");
        const raw = JSON.parse(rawText);
        const sealed = await sealBlob(JSON.stringify(raw), accountId);
        const check = await openBlob(sealed, accountId);
        if (check !== JSON.stringify(raw)) throw new Error("round trip failed");
        db.prepare(
          "INSERT OR IGNORE INTO account_state (account_id, data, updated_at) VALUES (?, ?, ?)",
        ).run(accountId, sealed, Date.now());
      }
      await lockFileMode(file);
      await rename(file, `${file}.migrated`).catch(() => undefined);
    } catch (cause) {
      failed = true;
      console.error(`[evercode] could not migrate ${file}: ${cause.message}`);
    }
  };
  await migrateStateFile(ROOT_ACCOUNT, LEGACY_STATE_FILE);
  try {
    const files = await readdir(ACCOUNTS_DIR);
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      await migrateStateFile(file.slice(0, -5), join(ACCOUNTS_DIR, file));
    }
  } catch {
    // No legacy account folder.
  }

  if (!failed) {
    db.prepare(
      "INSERT INTO meta (key, value) VALUES ('legacy_migrated', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(new Date().toISOString());
  }
}

async function readStoredState(accountId) {
  const db = await openDb();
  const row = prepared(
    db,
    "SELECT data FROM account_state WHERE account_id = ?",
  ).get(accountId);
  if (!row) return null;
  try {
    return JSON.parse(await openBlob(row.data, accountId));
  } catch {
    return null;
  }
}

async function loadState() {
  const accountId = currentAccount();
  if (stateCache.has(accountId)) return stateCache.get(accountId);
  const db = await openDb();
  const row = prepared(
    db,
    "SELECT data FROM account_state WHERE account_id = ?",
  ).get(accountId);
  let state;
  if (row) {
    // A row that exists must open. Never replace real data with an empty state.
    let raw;
    try {
      raw = JSON.parse(await openBlob(row.data, accountId));
    } catch (cause) {
      throw new Error(
        `The stored data for this account cannot be read: ${cause.message}`,
      );
    }
    state = { ...emptyState(), ...raw, version: STATE_VERSION };
  } else {
    state = emptyState();
  }
  stateCache.set(accountId, state);
  return state;
}

async function saveState(state) {
  const accountId = currentAccount();
  stateCache.set(accountId, state);
  const db = await openDb();
  const sealed = await sealBlob(JSON.stringify(state), accountId);
  prepared(
    db,
    "INSERT INTO account_state (account_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
  ).run(accountId, sealed, Date.now());
}

/* ------------------------------------------------------------------ */
/* Accounts: one isolated vault and workspace per account              */
/* ------------------------------------------------------------------ */

function hashSecret(value, salt) {
  return scryptSync(String(value), String(salt), 32).toString("hex");
}

function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

async function getAccountById(id) {
  const db = await openDb();
  const row = prepared(db, "SELECT data FROM accounts WHERE id = ?").get(id);
  if (!row) return null;
  return JSON.parse(await openBlob(row.data, id));
}

async function getAccountByEmail(email) {
  const db = await openDb();
  const row = prepared(
    db,
    "SELECT id, data FROM accounts WHERE email_hash = ?",
  ).get(await emailHashFor(email));
  if (!row) return null;
  return JSON.parse(await openBlob(row.data, row.id));
}

/** The Google or Apple user behind an account: the provider and its user id. */
async function identityHashFor({ provider, subject }) {
  const key = await loadMasterKey();
  return createHmac("sha256", key)
    .update(`evercode-identity:${provider}:${subject}`)
    .digest("hex");
}

async function getAccountByIdentity(identity) {
  const db = await openDb();
  const row = prepared(
    db,
    "SELECT account_id FROM identities WHERE identity_hash = ?",
  ).get(await identityHashFor(identity));
  return row ? await getAccountById(row.account_id) : null;
}

async function isLinked(accountId) {
  const db = await openDb();
  return Boolean(
    prepared(db, "SELECT 1 FROM identities WHERE account_id = ?").get(
      accountId,
    ),
  );
}

async function linkIdentity(identity, accountId) {
  const db = await openDb();
  db.prepare(
    "INSERT INTO identities (identity_hash, account_id) VALUES (?, ?)",
  ).run(await identityHashFor(identity), accountId);
}

async function insertAccount(account) {
  const db = await openDb();
  const sealed = await sealBlob(JSON.stringify(account), account.id);
  try {
    db.prepare(
      "INSERT INTO accounts (id, email_hash, data, created_at) VALUES (?, ?, ?, ?)",
    ).run(
      account.id,
      await emailHashFor(account.email),
      sealed,
      account.createdAt ?? new Date().toISOString(),
    );
  } catch (cause) {
    if (/UNIQUE/i.test(String(cause?.message))) {
      throw new Error(
        "An account with this email already exists on this server. Sign in instead.",
      );
    }
    throw cause;
  }
}

async function updateAccount(account) {
  const db = await openDb();
  const sealed = await sealBlob(JSON.stringify(account), account.id);
  db.prepare("UPDATE accounts SET data = ? WHERE id = ?").run(
    sealed,
    account.id,
  );
}

async function insertSession(tokenHash, accountId, expiresAt) {
  const db = await openDb();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare(
    "INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  ).run(tokenHash, accountId, expiresAt, Date.now());
}

async function removeSession(tokenHash) {
  const db = await openDb();
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

async function removeSessions(accountId) {
  const db = await openDb();
  db.prepare("DELETE FROM sessions WHERE account_id = ?").run(accountId);
}

async function deleteAccountRow(accountId) {
  const db = await openDb();
  await removeSessions(accountId);
  db.prepare("DELETE FROM account_state WHERE account_id = ?").run(accountId);
  db.prepare("DELETE FROM accounts WHERE id = ?").run(accountId);
}

async function storedAccountIds() {
  const db = await openDb();
  const ids = new Set([ROOT_ACCOUNT]);
  for (const row of db.prepare("SELECT id FROM accounts").all())
    ids.add(row.id);
  for (const row of db.prepare("SELECT account_id FROM account_state").all()) {
    ids.add(row.account_id);
  }
  return [...ids];
}

async function resolveAccount(req) {
  const token = text(req.headers["x-evercode-account-token"]);
  if (!token) return null;
  const db = await openDb();
  const tokenHash = hashToken(token);
  const session = prepared(
    db,
    "SELECT account_id, expires_at FROM sessions WHERE token_hash = ?",
  ).get(tokenHash);
  if (!session) return null;
  if (Number(session.expires_at) <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  return await getAccountById(session.account_id);
}

async function appendActivity(entry) {
  const state = await loadState();
  const record = {
    id: randomUUID(),
    at: new Date().toISOString(),
    ...entry,
  };
  state.activity = [record, ...state.activity].slice(0, ACTIVITY_LIMIT);
  await saveState(state);
  return record;
}

/* ------------------------------------------------------------------ */
/* Provider probes                                                     */
/* ------------------------------------------------------------------ */

const PROBE_TIMEOUT_MS = 12_000;

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const body = await response.text();
    let json = null;
    try {
      json = body ? JSON.parse(body) : null;
    } catch {
      json = null;
    }
    return { response, json, body };
  } finally {
    clearTimeout(timer);
  }
}

function failureDetail(response, body, json) {
  const message =
    json?.error?.message ??
    json?.message ??
    json?.error ??
    body?.slice(0, 200) ??
    "";
  return `${response.status} ${response.statusText}${message ? ` — ${String(message).slice(0, 200)}` : ""}`;
}

/**
 * Real key check: the provider's own authenticated endpoint must answer.
 * Returns { ok, detail, models? }.
 */
export async function probeProvider({ id, apiKey, baseUrl, model }) {
  const entry = PROVIDER_CATALOG.find((item) => item.id === id);
  const kind = entry?.probe ?? "openai";
  const base = text(baseUrl) || entry?.baseUrl || "";

  try {
    if (kind === "anthropic") {
      const { response, body, json } = await fetchJson(`${base}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: model || entry.model,
          max_tokens: 1,
          messages: [{ role: "user", content: "ping" }],
        }),
      });
      if (!response.ok)
        return { ok: false, detail: failureDetail(response, body, json) };
      return {
        ok: true,
        detail: `Anthropic accepted the key (${model || entry.model}).`,
      };
    }

    if (kind === "gemini") {
      const { response, body, json } = await fetchJson(
        `${base}/models?key=${encodeURIComponent(apiKey)}&pageSize=5`,
      );
      if (!response.ok)
        return { ok: false, detail: failureDetail(response, body, json) };
      const count = Array.isArray(json?.models) ? json.models.length : 0;
      return {
        ok: true,
        detail: `Google accepted the key (${count} models listed).`,
      };
    }

    if (kind === "openrouter") {
      const { response, body, json } = await fetchJson(`${base}/key`, {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      if (!response.ok)
        return { ok: false, detail: failureDetail(response, body, json) };
      const label = json?.data?.label ?? "key";
      return { ok: true, detail: `OpenRouter accepted the key (${label}).` };
    }

    if (kind === "github") {
      const { response, body, json } = await fetchJson(`${base}/user`, {
        headers: {
          authorization: `Bearer ${apiKey}`,
          accept: "application/vnd.github+json",
          "user-agent": "evercode",
        },
      });
      if (!response.ok)
        return { ok: false, detail: failureDetail(response, body, json) };
      const scopes = response.headers.get("x-oauth-scopes");
      return {
        ok: true,
        detail: `GitHub token for ${json?.login ?? "an account"}${
          scopes ? ` (scopes: ${scopes})` : ""
        }.`,
      };
    }

    // OpenAI-compatible: /models is authenticated on every provider here.
    if (!base)
      return { ok: false, detail: "Add a base URL for this provider." };
    const { response, body, json } = await fetchJson(`${base}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok)
      return { ok: false, detail: failureDetail(response, body, json) };
    const count = Array.isArray(json?.data) ? json.data.length : 0;
    return {
      ok: true,
      detail: `${entry?.label ?? id} accepted the key (${count} models).`,
    };
  } catch (cause) {
    return {
      ok: false,
      detail:
        cause?.name === "AbortError"
          ? "The provider did not answer in 12 seconds."
          : `Network error: ${cause?.message ?? "unknown"}`,
    };
  }
}

const probeCacheKey = (provider) => `${currentAccount()}:${provider.id}`;

function probeKey(provider) {
  const cacheKey = probeCacheKey(provider);
  const cached = probeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.promise;
  const promise = open(provider.sealedKey)
    .then((apiKey) =>
      probeProvider({
        id: provider.id,
        apiKey,
        baseUrl: provider.baseUrl,
        model: provider.model,
      }),
    )
    .catch((cause) => ({ ok: false, detail: `Vault error: ${cause.message}` }));
  probeCache.set(cacheKey, { at: Date.now(), promise });
  return promise;
}

export function providerView(provider) {
  return {
    id: provider.id,
    provider: provider.provider,
    label: provider.label,
    model: provider.model,
    baseUrl: provider.baseUrl,
    hint: provider.hint,
    createdAt: provider.createdAt,
  };
}

/* ------------------------------------------------------------------ */
/* Agent Server bridge                                                 */
/* ------------------------------------------------------------------ */

async function agent(backendUrl, sessionKey, path, options = {}) {
  const headers = {
    "content-type": "application/json",
    ...(sessionKey ? { "x-session-api-key": sessionKey } : {}),
    ...(options.headers ?? {}),
  };
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 30_000,
  );
  try {
    const response = await fetch(`${backendUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const raw = await response.text();
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const detail =
        json?.detail ??
        json?.message ??
        raw.slice(0, 300) ??
        response.statusText;
      const error = new Error(
        typeof detail === "string"
          ? detail
          : JSON.stringify(detail).slice(0, 300),
      );
      error.status = response.status;
      throw error;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Model routing                                                       */
/* ------------------------------------------------------------------ */

async function pickHealthyProvider() {
  const state = await loadState();
  const candidates = state.providers.filter(
    (provider) => provider.provider !== "github",
  );
  const attempts = [];
  for (const provider of candidates) {
    const result = await probeKey(provider);
    attempts.push({
      id: provider.id,
      label: provider.label,
      ok: result.ok,
      detail: result.detail,
    });
    if (result.ok) return { provider, attempts };
  }
  return { provider: null, attempts };
}

/** What LiteLLM calls a provider, where that is not the id in the catalog. */
const LITELLM_PROVIDERS = {
  together: "together_ai",
  fireworks: "fireworks_ai",
  nvidia: "nvidia_nim",
  // LiteLLM's own `huggingface` takes another address, so use the general one.
  huggingface: "openai",
  custom: "openai",
};

/**
 * The model name the Agent Server needs. It gives the name to LiteLLM, which
 * reads the provider from the part before the first `/`. Without that part a
 * chat fails with "LLM Provider NOT provided", or goes to another provider:
 * `gemini-2.5-pro` to Vertex AI, and `anthropic/...` on OpenRouter to Anthropic.
 */
export function agentModel({ provider, model }) {
  const entry = PROVIDER_CATALOG.find((item) => item.id === provider);
  if (!model || !entry) return model;
  const prefix = `${entry.local ? "openai" : (LITELLM_PROVIDERS[provider] ?? provider)}/`;
  // Someone may type the LiteLLM name. On Hugging Face `openai/` is an owner.
  if (provider !== "huggingface" && model.startsWith(prefix)) return model;
  return `${prefix}${model}`;
}

async function providerLlm(provider) {
  const entry = PROVIDER_CATALOG.find((item) => item.id === provider.provider);
  return {
    model: agentModel(provider),
    api_key: await open(provider.sealedKey),
    ...(provider.baseUrl ? { base_url: provider.baseUrl } : {}),
    ...(entry?.local ? { timeout: LOCAL_MODEL_TIMEOUT_SECONDS } : {}),
    // With these the Agent Server shortens a long chat before it is too long.
    ...(provider.contextSize
      ? {
          max_input_tokens:
            provider.contextSize - LOCAL_MODEL_MAX_ANSWER_TOKENS,
          max_output_tokens: LOCAL_MODEL_MAX_ANSWER_TOKENS,
        }
      : {}),
  };
}

/** Seal a key and save it. A key for the same provider and address goes. */
async function storeProvider({ apiKey, ...fields }) {
  const state = await loadState();
  state.providers = state.providers.filter(
    (provider) =>
      !(
        provider.provider === fields.provider &&
        (provider.baseUrl ?? "") === (fields.baseUrl ?? "")
      ),
  );
  const sealedKey = await seal(apiKey);
  // Prove the stored copy decrypts before the save is reported as done.
  let roundTrip = "";
  try {
    roundTrip = await open(sealedKey);
  } catch (cause) {
    throw new Error(
      `The vault could not read the new key back: ${cause.message}`,
    );
  }
  if (roundTrip !== apiKey) {
    throw new Error("The vault wrote the key wrongly. Nothing was saved.");
  }
  const record = {
    id: randomUUID(),
    ...fields,
    sealedKey,
    hint: mask(apiKey),
    createdAt: new Date().toISOString(),
  };
  state.providers.push(record);
  await saveState(state);
  return record;
}

/** Name of the Agent Server model profile that holds a stored key. */
const providerProfileName = (provider) =>
  `${provider.provider}-${provider.id.slice(0, 8)}`;

/**
 * Make a stored key the model of the whole app, for chats too. A model profile
 * is where the app itself keeps its models: the Agent Server encrypts the key
 * and masks it in every reply.
 */
async function applyProvider(backendUrl, sessionKey, provider) {
  const profile = `/api/profiles/${providerProfileName(provider)}`;
  await agent(backendUrl, sessionKey, profile, {
    method: "POST",
    body: { llm: await providerLlm(provider) },
  });
  await agent(backendUrl, sessionKey, `${profile}/activate`, {
    method: "POST",
  });
}

/** True when chats have a model: one with a key, or a ChatGPT subscription. */
async function appHasModel(backendUrl, sessionKey) {
  const saved = await agent(backendUrl, sessionKey, "/api/profiles");
  const active = saved?.profiles?.find(
    (profile) => profile.name === saved.active_profile,
  );
  if (!active || active.api_key_set) return Boolean(active);
  const detail = await agent(
    backendUrl,
    sessionKey,
    `/api/profiles/${encodeURIComponent(active.name)}`,
  );
  return detail?.config?.auth_type === "subscription";
}

/** Take a deleted key out of the app: its profile, and the settings copy. */
async function forgetProvider(backendUrl, sessionKey, provider) {
  const name = providerProfileName(provider);
  const saved = await agent(backendUrl, sessionKey, "/api/profiles");
  if (!saved?.profiles?.some((profile) => profile.name === name)) return;
  // Activating a profile copies its key into the settings, and deleting the
  // profile leaves that copy in place.
  if (saved.active_profile === name) {
    await agent(backendUrl, sessionKey, "/api/settings", {
      method: "PATCH",
      body: { agent_settings_diff: { llm: { api_key: null } } },
    });
  }
  await agent(backendUrl, sessionKey, `/api/profiles/${name}`, {
    method: "DELETE",
  });
}

/**
 * Earlier versions wrote the model and its key into `misc_settings`. The Agent
 * Server never read them there, and it returned the key unmasked.
 */
async function clearExposedKey(backendUrl, sessionKey) {
  const settings = await agent(backendUrl, sessionKey, "/api/settings").catch(
    () => null,
  );
  if (!settings?.misc_settings?.llm_api_key) return;
  await agent(backendUrl, sessionKey, "/api/settings", {
    method: "PATCH",
    body: {
      misc_settings_diff: {
        llm_model: null,
        llm_api_key: null,
        llm_base_url: null,
      },
    },
  });
}

/* ------------------------------------------------------------------ */
/* Git                                                                 */
/* ------------------------------------------------------------------ */

const GIT_ENV_HELPER =
  '!f() { echo "username=x-access-token"; echo "password=$EVERCODE_GIT_TOKEN"; }; f';

function runGit(args, { cwd, token, timeoutMs = 240_000 } = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        ...(token ? { EVERCODE_GIT_TOKEN: token } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (data) => {
      stdout += data.toString();
    });
    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({ code: 1, stdout, stderr: error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function githubToken() {
  const state = await loadState();
  const entry = state.providers.find(
    (provider) => provider.provider === "github",
  );
  if (!entry) return null;
  try {
    return await open(entry.sealedKey);
  } catch {
    return null;
  }
}

export function parseRepoInput(input) {
  const value = text(input);
  const full =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
      value,
    );
  const short = /^([\w.-]+)\/([\w.-]+)$/.exec(value);
  const match = full ?? short;
  if (!match) return null;
  const [, owner, repo] = match;
  if (!owner || !repo) return null;
  return { owner, repo, url: `https://github.com/${owner}/${repo}` };
}

async function cloneRepo({ repoInput, branch }) {
  const parsed = parseRepoInput(repoInput);
  if (!parsed)
    throw new Error("Use a GitHub URL like https://github.com/owner/repo.");
  const root = repoRoot();
  ensureDir(root);
  const target = join(root, `${parsed.owner}__${parsed.repo}`);
  const token = await githubToken();
  const helperArgs = token ? ["-c", `credential.helper=${GIT_ENV_HELPER}`] : [];

  if (existsSync(join(target, ".git"))) {
    const fetch = await runGit([...helperArgs, "fetch", "--all", "--prune"], {
      cwd: target,
      token,
    });
    const checkout = await runGit(
      [...helperArgs, "checkout", branch || "main"],
      { cwd: target, token },
    );
    const pull = await runGit([...helperArgs, "pull", "--ff-only"], {
      cwd: target,
      token,
    });
    return {
      path: target,
      cloned: false,
      source: parsed.url,
      branch,
      fetch: fetch.code === 0,
      checkout: checkout.code === 0 ? null : checkout.stderr.slice(0, 300),
      pull: pull.code === 0 ? null : pull.stderr.slice(0, 300),
      tokenUsed: Boolean(token),
    };
  }

  const args = [
    ...helperArgs,
    "clone",
    "--depth",
    "1",
    ...(branch ? ["--branch", branch] : []),
    parsed.url,
    target,
  ];
  const clone = await runGit(args, { token });
  if (clone.code !== 0) {
    throw new Error(
      `git clone failed: ${clone.stderr.split("\n").filter(Boolean).slice(-3).join(" ")}`,
    );
  }
  return {
    path: target,
    cloned: true,
    source: parsed.url,
    branch,
    tokenUsed: Boolean(token),
  };
}

async function repoHead(dir) {
  const head = await runGit(["log", "-1", "--pretty=%H%n%an%n%s"], {
    cwd: dir,
  });
  const count = await runGit(["ls-files"], { cwd: dir });
  return {
    commit: head.code === 0 ? head.stdout.split("\n")[0] : null,
    author: head.code === 0 ? head.stdout.split("\n")[1] : null,
    subject: head.code === 0 ? head.stdout.split("\n")[2] : null,
    files:
      count.code === 0 ? count.stdout.split("\n").filter(Boolean).length : 0,
  };
}

/* ------------------------------------------------------------------ */
/* Swarm                                                               */
/* ------------------------------------------------------------------ */

export const SWARM_ROLES = [
  {
    id: "architect",
    title: "Architect",
    focus: "map the code and pick the smallest safe design before edits",
  },
  {
    id: "implementation",
    title: "Implementation",
    focus: "build the change end to end",
  },
  {
    id: "frontend",
    title: "Frontend",
    focus: "own UI, state and accessibility of the change",
  },
  {
    id: "backend",
    title: "Backend",
    focus: "own APIs, jobs, data flow and error handling",
  },
  {
    id: "tests",
    title: "Tests",
    focus: "add or fix automated checks for the change",
  },
  {
    id: "qa",
    title: "QA",
    focus: "walk real user flows and record failures with exact steps",
  },
  {
    id: "review",
    title: "Reviewer",
    focus: "read the diff and list correctness or security problems",
  },
  {
    id: "build",
    title: "Build",
    focus: "install dependencies, run the build and fix blockers",
  },
  {
    id: "docs",
    title: "Docs",
    focus: "update README and user-facing notes for the change",
  },
  {
    id: "performance",
    title: "Performance",
    focus: "find slow paths and propose measured fixes",
  },
  {
    id: "security",
    title: "Security",
    focus: "look for injection, secret leaks and unsafe shell use",
  },
  {
    id: "auth",
    title: "Auth & accounts",
    focus: "check sign-in, sessions, roles and per-account isolation",
  },
  {
    id: "data",
    title: "Data",
    focus: "check fixtures, migrations, schemas and data shapes",
  },
  {
    id: "api",
    title: "API design",
    focus: "check request and response contracts and error codes",
  },
  {
    id: "integration",
    title: "Integrations",
    focus: "check connectors, plugins, webhooks and third-party calls",
  },
  {
    id: "refactor",
    title: "Refactor",
    focus: "remove duplication without changing behaviour",
  },
  {
    id: "debugging",
    title: "Debugger",
    focus: "reproduce the bug, find the root cause and prove the fix",
  },
  {
    id: "dependencies",
    title: "Dependencies",
    focus: "check versions, licenses and known advisories",
  },
  {
    id: "release",
    title: "Release",
    focus: "check versioning, changelog, install and rollback path",
  },
  {
    id: "devops",
    title: "DevOps",
    focus: "check CI, scripts, env vars and deploy config",
  },
  {
    id: "mobile",
    title: "Mobile & tablet",
    focus: "check small screens, touch targets and layout from 360 to 820 px",
  },
  {
    id: "accessibility",
    title: "Accessibility",
    focus: "check labels, focus order, contrast and keyboard paths",
  },
  {
    id: "i18n",
    title: "Localization",
    focus: "check text keys, plurals and layouts in other languages",
  },
  {
    id: "observability",
    title: "Observability",
    focus: "check logs, activity history and failure messages",
  },
  {
    id: "cost",
    title: "Cost",
    focus: "find wasted tokens, loops and calls that can be avoided",
  },
  {
    id: "planner",
    title: "Planner",
    focus:
      "break the goal into ordered tasks, each with a check that proves it",
  },
  {
    id: "researcher",
    title: "Researcher",
    focus:
      "read docs and library sources, then compare options before any code is written",
  },
  {
    id: "e2e",
    title: "End-to-end",
    focus: "write and run browser tests for the main user flows",
  },
  {
    id: "migration",
    title: "Migration",
    focus: "plan and run data or schema changes, each with a tested rollback",
  },
  {
    id: "typing",
    title: "Types",
    focus: "tighten types and remove unsafe casts without changing behaviour",
  },
  {
    id: "error-handling",
    title: "Error handling",
    focus: "check error paths, retries, timeouts and the messages users see",
  },
  {
    id: "concurrency",
    title: "Concurrency",
    focus: "find races, lost updates and shared state that breaks under load",
  },
  {
    id: "ux-copy",
    title: "UX copy",
    focus: "check labels, empty states and error text for clarity and tone",
  },
  {
    id: "seo",
    title: "SEO & sharing",
    focus:
      "check page titles, meta tags and social previews on every public page",
  },
  {
    id: "recovery",
    title: "Recovery",
    focus: "check restarts, backups and the steps to restore after a failure",
  },
  {
    id: "cleanup",
    title: "Cleanup",
    focus:
      "remove dead code, unused files and stale config, then prove nothing broke",
  },
  {
    id: "compat",
    title: "Compatibility",
    focus:
      "check browsers, Node versions and operating systems the app supports",
  },
];

/** Named teams of subagents. Each swarm or loop can pick one plan. */
export const SWARM_PRESETS = [
  {
    id: "all",
    label: "All-round team",
    description:
      "Every subagent role, in order, with extra passes when the swarm is large.",
    roles: SWARM_ROLES.map((role) => role.id),
  },
  {
    id: "ship",
    label: "Build and ship",
    description:
      "From design to docs: build the change, test it, review it and get it out.",
    roles: [
      "architect",
      "implementation",
      "tests",
      "build",
      "review",
      "docs",
      "integration",
      "qa",
    ],
  },
  {
    id: "fix",
    label: "Fix a bug",
    description: "Reproduce, fix, prove the fix and check the release path.",
    roles: [
      "debugging",
      "implementation",
      "tests",
      "review",
      "build",
      "release",
    ],
  },
  {
    id: "secure",
    label: "Security audit",
    description: "Review secrets, auth, dependencies and unsafe input paths.",
    roles: ["security", "auth", "dependencies", "review", "tests", "data"],
  },
  {
    id: "frontend",
    label: "Web UI and mobile",
    description:
      "Cover desktop, tablet and phone layouts, touch targets and text.",
    roles: ["frontend", "mobile", "accessibility", "i18n", "tests", "review"],
  },
  {
    id: "quick",
    label: "Quick check (3 agents)",
    description: "A small team for fast checks: build it, test it, review it.",
    roles: ["implementation", "tests", "review"],
  },
  {
    id: "plan-first",
    label: "Plan first",
    description:
      "Research and plan before any edit, then build the planned tasks in order.",
    roles: [
      "planner",
      "researcher",
      "architect",
      "implementation",
      "tests",
      "review",
    ],
  },
  {
    id: "feature-full",
    label: "Full feature",
    description:
      "A whole feature: back end, front end, end-to-end tests, accessibility and docs.",
    roles: [
      "planner",
      "backend",
      "frontend",
      "tests",
      "e2e",
      "accessibility",
      "docs",
      "review",
      "qa",
    ],
  },
  {
    id: "reliability",
    label: "Reliability",
    description:
      "Find failure paths, races and recovery gaps, then prove each fix with a test.",
    roles: [
      "error-handling",
      "concurrency",
      "debugging",
      "tests",
      "observability",
      "recovery",
      "review",
    ],
  },
  {
    id: "migration",
    label: "Data migration",
    description:
      "Plan a schema or data change, run it with a rollback and verify it end to end.",
    roles: [
      "planner",
      "migration",
      "data",
      "tests",
      "build",
      "review",
      "release",
    ],
  },
  {
    id: "overnight",
    label: "Overnight upkeep",
    description:
      "Quiet upkeep while nobody is watching: cleanup, types, dependencies, tests and docs.",
    roles: ["cleanup", "typing", "dependencies", "tests", "docs", "review"],
  },
  {
    id: "polish",
    label: "Polish and reach",
    description:
      "Make it clearer and reachable: copy, accessibility, mobile, languages, sharing and browsers.",
    roles: [
      "ux-copy",
      "accessibility",
      "mobile",
      "i18n",
      "seo",
      "compat",
      "qa",
    ],
  },
];

/**
 * Turn a preset and a worker count into one role per worker. A swarm larger
 * than the preset adds extra passes instead of repeating the same prompt.
 */
export function resolveSwarmRoles(presetId, count) {
  const total = Math.max(1, Math.min(MAX_SWARM_WORKERS, Number(count) || 4));
  const preset =
    SWARM_PRESETS.find((item) => item.id === presetId) ?? SWARM_PRESETS[0];
  const roster = preset.roles
    .map((id) => SWARM_ROLES.find((role) => role.id === id))
    .filter(Boolean);
  const list = roster.length ? roster : SWARM_ROLES;
  return Array.from({ length: total }, (_, index) => {
    const base = list[index % list.length];
    const pass = Math.floor(index / list.length) + 1;
    return {
      ...base,
      agent: base.id,
      pass,
      label: pass > 1 ? `${base.focus} (pass ${pass})` : base.focus,
    };
  });
}

/** The public list of subagents the app shows on the Agents page. */
export function subagentRoster() {
  return SWARM_ROLES.map((role) => ({
    id: role.id,
    title: role.title,
    focus: role.focus,
  }));
}

function workerPrompt({ goal, index, total, role, repo }) {
  return [
    `You are worker ${index + 1} of ${total} in a smartoai.agents swarm.`,
    `Your focus: ${role}.`,
    repo ? `Repository: ${repo}.` : "",
    `Shared goal: ${goal}`,
    "",
    "Rules:",
    "- Work only on your focus. Do not undo another worker's files.",
    "- Run the checks you can run. Report exact commands and results.",
    "- Do not ask for approval. Finish and report.",
    "- End with: DONE, CHANGED (files), CHECKED (commands and results), OPEN (gaps).",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The Agent Server's own settings with real secret values. Without the header
 * the server masks them, and a masked connector token cannot sign in.
 */
async function serverSettings(backendUrl, sessionKey) {
  return agent(backendUrl, sessionKey, "/api/settings", {
    headers: { "x-expose-secrets": "plaintext" },
  }).catch(() => null);
}

/**
 * Agent settings for a server-side run on a stored key. The Agent Server adds
 * its standard tools (terminal, file editor, task tracker) to `agent_settings`;
 * the same fields sent as `agent` would start an agent with no tools at all.
 * The key is used for this conversation only and never enters a prompt or log.
 */
async function buildAgentSettings(provider, settings) {
  const mcpConfig = settings?.agent_settings?.mcp_config;
  return {
    agent_kind: "openhands",
    llm: await providerLlm(provider),
    ...(mcpConfig && typeof mcpConfig === "object"
      ? { mcp_config: mcpConfig }
      : {}),
  };
}

/** Can the Agent Server's own settings start a run as they are? */
function canRunOnServerSettings(settings) {
  const agentSettings = settings?.agent_settings;
  if (!agentSettings) return false;
  if (agentSettings.agent_kind === "acp") return true;
  return Boolean(
    settings.llm_api_key_is_set ||
    agentSettings.llm?.base_url ||
    agentSettings.llm?.auth_type === "subscription",
  );
}

/** `folder` separates work that has no project, inside the account's own files. */
async function resolveWorkspace(repo, branch, folder = "") {
  if (repo) {
    // An imported project can be named by its folder (owner__repo) or by
    // owner/repo. Both point at the same clone under REPO_DIR.
    const root = repoRoot();
    const imported = resolve(root, String(repo));
    if (
      imported !== root &&
      imported.startsWith(`${root}${sep}`) &&
      existsSync(join(imported, ".git"))
    ) {
      return imported;
    }
    const parsed = parseRepoInput(repo);
    if (parsed) {
      const target = join(root, `${parsed.owner}__${parsed.repo}`);
      if (!existsSync(join(target, ".git"))) {
        await cloneRepo({ repoInput: repo, branch: branch || "main" });
      }
      return target;
    }
  }
  const fallback = join(dirname(repoRoot()), "workspace", folder);
  ensureDir(fallback);
  return fallback;
}

/**
 * Pick what runs the agents: the first stored provider key that answers, or
 * the Agent Server's own configured model when the vault has no working key.
 */
async function resolveRunner(backendUrl, sessionKey) {
  const chosen = await pickHealthyProvider();
  const settings = await serverSettings(backendUrl, sessionKey);
  if (chosen.provider) {
    return {
      model: agentModel(chosen.provider),
      label: chosen.provider.label,
      agentSettings: await buildAgentSettings(chosen.provider, settings),
    };
  }

  // Free-only mode promises that no paid model runs, and the price of the
  // server's own model is unknown here.
  if (!FREE_ONLY && canRunOnServerSettings(settings)) {
    const agentSettings = settings.agent_settings;
    return {
      model: agentSettings.llm?.model ?? agentSettings.agent_kind,
      label: "App settings",
      agentSettings,
    };
  }

  // No working key anywhere. Do not start runs on a model without a key:
  // they would fail later and hide the real cause. Say it now.
  throw new Error(
    `No model is available. Add a provider key on the Providers page, or set a model in the app settings. Tried: ${
      chosen.attempts
        .map((item) => `${item.label} (${item.detail})`)
        .join("; ") || "no keys stored"
    }`,
  );
}

async function startSwarm({
  backendUrl,
  sessionKey,
  goal,
  workers,
  repo,
  branch,
  preset,
  workingDir: fixedDir = null,
  history = null,
}) {
  const count = Math.max(1, Math.min(MAX_SWARM_WORKERS, Number(workers) || 4));
  const planPreset =
    SWARM_PRESETS.find((item) => item.id === preset) ?? SWARM_PRESETS[0];
  const workingDir = fixedDir ?? (await resolveWorkspace(repo, branch));
  const runner = await resolveRunner(backendUrl, sessionKey);
  const model = runner.model;
  const providerLabel = runner.label;
  const agentSettings = runner.agentSettings;

  const id = randomUUID();
  const run = {
    id,
    goal,
    repo: repo || null,
    branch: branch || null,
    preset: planPreset.id,
    presetLabel: planPreset.label,
    model,
    provider: providerLabel,
    startedAt: new Date().toISOString(),
    status: "running",
    accountId: currentAccount(),
    workers: [],
    combined: null,
  };

  for (const role of resolveSwarmRoles(planPreset.id, count)) {
    run.workers.push({
      index: run.workers.length,
      agent: role.id,
      title: role.title,
      role: role.label,
      status: "starting",
      conversationId: null,
      answer: null,
      error: null,
    });
  }

  // Create in batches. A large swarm must not open hundreds of sockets at once.
  let cursor = 0;
  const createNext = async () => {
    while (cursor < run.workers.length) {
      const entry = run.workers[cursor];
      cursor += 1;
      const body = {
        workspace: { kind: "LocalWorkspace", working_dir: workingDir },
        agent_settings: agentSettings,
        initial_message: {
          role: "user",
          content: [
            {
              type: "text",
              text: workerPrompt({
                goal: history ?? goal,
                index: entry.index,
                total: count,
                role: entry.role,
                repo,
              }),
            },
          ],
          run: true,
        },
        confirmation_policy: { kind: "NeverConfirm" },
      };
      // A busy server can drop one create. Try it once more before giving up.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const created = await agent(
            backendUrl,
            sessionKey,
            "/api/conversations",
            {
              method: "POST",
              body,
              timeoutMs: 120_000,
            },
          );
          entry.conversationId =
            created?.conversation_id ?? created?.id ?? null;
          entry.status = entry.conversationId ? "running" : "error";
          if (!entry.conversationId) {
            entry.error = `Unexpected create reply: ${JSON.stringify(created).slice(0, 200)}`;
          }
          break;
        } catch (cause) {
          entry.status = "error";
          entry.error = cause.message.slice(0, 300);
        }
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(SWARM_CREATE_CONCURRENCY, count) }, () =>
      createNext(),
    ),
  );

  run.workersStarted = run.workers.filter(
    (worker) => worker.conversationId,
  ).length;
  run.status = run.workersStarted > 0 ? "running" : "failed";
  swarmRuns.set(id, run);
  await persistSwarms();

  await appendActivity({
    kind: "swarm",
    title: `Swarm of ${count} agents started`,
    detail: `${goal.slice(0, 180)} · ${providerLabel} (${model})`,
    ref: id,
    status: run.status,
  });

  void finishSwarm({ backendUrl, sessionKey, id });
  return run;
}

/** Keep the last runs on disk so a restart still shows what was done. */
async function persistSwarms() {
  const state = await loadState();
  state.swarms = [...swarmRuns.values()]
    .filter((run) => (run.accountId ?? ROOT_ACCOUNT) === currentAccount())
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 10)
    .map((run) => ({
      ...run,
      workers: run.workers.slice(0, MAX_SWARM_WORKERS),
    }));
  await saveState(state);
}

async function recentEvents(backendUrl, sessionKey, conversationId) {
  const events = await agent(
    backendUrl,
    sessionKey,
    `/api/conversations/${conversationId}/events/search?limit=50`,
    { timeoutMs: 20_000 },
  ).catch(() => null);
  return Array.isArray(events)
    ? events
    : (events?.items ?? events?.events ?? []);
}

/** The worker's final text. Fall back to the event log when the summary is empty. */
async function finalAnswerText(backendUrl, sessionKey, conversationId) {
  const direct = await agent(
    backendUrl,
    sessionKey,
    `/api/conversations/${conversationId}/agent_final_response`,
  ).catch(() => null);
  const fromSummary =
    direct?.response ?? direct?.content ?? direct?.agent_response ?? "";
  if (String(fromSummary).trim()) return String(fromSummary).trim();

  const events = await recentEvents(backendUrl, sessionKey, conversationId);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.kind !== "MessageEvent" || event?.source !== "agent") continue;
    const parts = Array.isArray(event?.llm_message?.content)
      ? event.llm_message.content
      : [];
    const joined = parts
      .filter((part) => part?.type === "text")
      .map((part) => part.text)
      .join("\n")
      .trim();
    if (joined) return joined;
  }
  return "";
}

/**
 * Where one conversation stands. Throws when the Agent Server does not answer,
 * which says nothing about the run: callers ask again later.
 */
async function conversationOutcome(backendUrl, sessionKey, conversationId) {
  let info;
  try {
    info = await agent(
      backendUrl,
      sessionKey,
      `/api/conversations/${conversationId}`,
    );
  } catch (cause) {
    if (cause.status !== 404) throw cause;
    return { state: "stopped", report: "The conversation was deleted." };
  }
  const status = String(
    info?.execution_status ?? info?.status ?? "",
  ).toLowerCase();

  if (status === "error" || status === "stuck") {
    const events = await recentEvents(backendUrl, sessionKey, conversationId);
    const failure = events.findLast(
      (event) => event?.kind === "ConversationErrorEvent",
    );
    return {
      state: "failed",
      report: failure
        ? `${failure.code ?? status}: ${String(failure.detail ?? "").slice(0, 200)}`
        : status === "stuck"
          ? "The agent was repeating itself and was stopped."
          : "The run ended early, for example because the agent server restarted.",
    };
  }
  if (status === "paused") {
    return {
      state: "stopped",
      report: "The run was stopped before it finished.",
    };
  }
  if (status === "finished" || status === "idle") {
    const answer = await finalAnswerText(
      backendUrl,
      sessionKey,
      conversationId,
    );
    if (answer) return { state: "done", report: answer };
    // A new conversation is idle until its first step starts.
    if (status === "idle") return { state: "running" };
    return { state: "failed", report: "The run ended with no answer text." };
  }
  return { state: "running" };
}

/** Stop a conversation at once, also in the middle of a model call. */
async function interruptConversation(backendUrl, sessionKey, conversationId) {
  await agent(
    backendUrl,
    sessionKey,
    `/api/conversations/${conversationId}/interrupt`,
    { method: "POST" },
  );
}

/** Interrupt every worker that is still going. `finishSwarm` then closes the run. */
async function stopSwarm(backendUrl, sessionKey, id) {
  const workers = swarmRuns.get(id)?.workers ?? [];
  await Promise.allSettled(
    workers
      .filter((worker) => worker.status === "running")
      .map((worker) =>
        interruptConversation(backendUrl, sessionKey, worker.conversationId),
      ),
  );
}

async function finishSwarm({ backendUrl, sessionKey, id }) {
  const run = swarmRuns.get(id);
  if (!run) return;
  const deadline = Date.now() + 45 * 60_000;

  while (Date.now() < deadline) {
    let pending = 0;
    for (const worker of run.workers) {
      if (
        !worker.conversationId ||
        worker.status === "done" ||
        worker.status === "error"
      ) {
        continue;
      }
      const outcome = await conversationOutcome(
        backendUrl,
        sessionKey,
        worker.conversationId,
      ).catch(() => ({ state: "running" }));
      if (outcome.state === "done") {
        worker.answer = outcome.report;
        worker.status = "done";
        continue;
      }
      if (outcome.state !== "running") {
        worker.status = "error";
        worker.error = outcome.report;
        continue;
      }
      pending += 1;
    }

    if (pending === 0) break;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 8000));
  }

  await stopSwarm(backendUrl, sessionKey, id);
  for (const worker of run.workers) {
    if (worker.status !== "done" && worker.status !== "error") {
      worker.status = "timeout";
      worker.error = "The run did not finish within 45 minutes.";
    }
  }

  const done = run.workers.filter((worker) => worker.answer);
  run.status = done.length > 0 ? "finished" : "failed";
  run.combined =
    done.length > 0
      ? done
          .map(
            (worker) =>
              `### Worker ${worker.index + 1} — ${worker.role}\n\n${worker.answer}`,
          )
          .join("\n\n")
      : "No worker returned an answer.";
  run.finishedAt = new Date().toISOString();
  await persistSwarms();

  await appendActivity({
    kind: "swarm",
    title: `Swarm finished (${done.length}/${run.workers.length} answers)`,
    detail: run.goal.slice(0, 180),
    ref: id,
    status: run.status,
  });
}

/* ------------------------------------------------------------------ */
/* 24/7 loops                                                          */
/* ------------------------------------------------------------------ */

function publicLoop(loop) {
  return {
    id: loop.id,
    goal: loop.goal,
    repo: loop.repo,
    branch: loop.branch,
    folder: loop.folder ?? null,
    intervalMinutes: loop.intervalMinutes,
    status: loop.status,
    /** True while a run is in progress; the next one waits for it. */
    running: Boolean(loop.current),
    runs: loop.runs,
    lastRunAt: loop.lastRunAt,
    lastConversationId: loop.lastConversationId,
    lastError: loop.lastError,
    lastReport: loop.lastReport,
    nextRunAt: loop.nextRunAt,
    startedAt: loop.startedAt,
    workers: loop.workers ?? 1,
    preset: loop.preset ?? "all",
  };
}

/** Start one run of a loop: a single conversation, or a swarm of agents. */
async function startLoopRun(loop, { backendUrl, sessionKey }) {
  // Loops without a project get a folder each, so they never mix their files.
  const workingDir =
    loop.folder ??
    (await resolveWorkspace(loop.repo, loop.branch, `loop-${loop.id}`));

  if (loop.workers > 1) {
    const run = await startSwarm({
      backendUrl,
      sessionKey,
      goal: loop.goal,
      history: loopGoalWithHistory(loop),
      workers: loop.workers,
      preset: loop.preset,
      repo: loop.repo,
      branch: loop.branch,
      workingDir,
    });
    if (run.status === "failed") {
      throw new Error(
        `The swarm could not start its agents: ${run.workers[0]?.error ?? "no reason given"}`,
      );
    }
    return {
      kind: "swarm",
      id: run.id,
      conversationId:
        run.workers.find((worker) => worker.conversationId)?.conversationId ??
        null,
      detail: `${run.workersStarted} agents · swarm ${run.id}`,
    };
  }

  const runner = await resolveRunner(backendUrl, sessionKey);
  const prompt = loopRunPrompt(loop, workingDir);
  const created = await agent(backendUrl, sessionKey, "/api/conversations", {
    method: "POST",
    body: {
      workspace: { kind: "LocalWorkspace", working_dir: workingDir },
      agent_settings: runner.agentSettings,
      initial_message: {
        role: "user",
        content: [{ type: "text", text: prompt }],
        run: true,
      },
      confirmation_policy: { kind: "NeverConfirm" },
    },
    timeoutMs: 60_000,
  });
  const id = created?.conversation_id ?? created?.id;
  if (!id) {
    throw new Error(
      `Unexpected create reply: ${JSON.stringify(created).slice(0, 200)}`,
    );
  }
  return {
    kind: "conversation",
    id,
    conversationId: id,
    detail: `${runner.label} (${runner.model})`,
  };
}

async function loopRunOutcome(run, { backendUrl, sessionKey }) {
  if (run.kind === "conversation") {
    return conversationOutcome(backendUrl, sessionKey, run.id);
  }
  const swarm = swarmRuns.get(run.id);
  if (!swarm) {
    return { state: "stopped", report: "The swarm is no longer stored." };
  }
  if (swarm.status === "running") return { state: "running" };
  return {
    state: swarm.status === "finished" ? "done" : "failed",
    report:
      swarm.status === "finished"
        ? swarm.combined
        : `No agent finished. ${swarm.workers[0]?.error ?? ""}`.trim(),
  };
}

/* ------------------------------------------------------------------ */
/* Skills and connectors: store, install, restore                      */
/* ------------------------------------------------------------------ */

/**
 * The Agent Server only loads a skill when SKILL.md starts with front matter
 * that has a name and a description. Add it when an upload has none, so the
 * skill actually fires instead of sitting on disk.
 */
export function ensureSkillFrontMatter(name, content, fallbackDescription) {
  const body = String(content ?? "");
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(body)) return body;
  const firstLine =
    body
      .split("\n")
      .map((line) => line.replace(/^#+\s*/, "").trim())
      .find(Boolean) ?? "Uploaded skill";
  const description = (fallbackDescription || firstLine)
    .slice(0, 200)
    .replace(/\s+/g, " ");
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
}

let skillDirCache = null;

/**
 * The Agent Server loads personal skills from two folders. Find the one it
 * really reports skills from, so a skill lands in one place only (two copies
 * make the server log a duplicate warning).
 */
async function listAgentSkills(backendUrl, sessionKey) {
  try {
    const listed = await agent(backendUrl, sessionKey, "/api/skills", {
      method: "POST",
      body: {
        load_public: false,
        load_user: true,
        load_project: false,
        load_org: false,
      },
      timeoutMs: 20_000,
    });
    const items = Array.isArray(listed) ? listed : (listed?.skills ?? []);
    return Array.isArray(items) ? items : [];
  } catch {
    return null;
  }
}

async function chooseSkillDir(backendUrl, sessionKey) {
  if (skillDirCache) return skillDirCache;
  const counts = new Map(SKILL_LOAD_DIRS.map((dir) => [dir, 0]));
  const items = (await listAgentSkills(backendUrl, sessionKey)) ?? [];
  for (const item of items) {
    // The server reports the file it loaded as `source`.
    const path = String(item?.source ?? item?.path ?? "");
    for (const dir of SKILL_LOAD_DIRS) {
      if (path.startsWith(dir)) counts.set(dir, (counts.get(dir) ?? 0) + 1);
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const winner =
    ranked[0] && ranked[0][1] > 0 ? ranked[0][0] : SKILL_LOAD_DIRS[1];
  if (ranked[0] && ranked[0][1] > 0) skillDirCache = winner;
  return winner;
}

/** Write the skill into the folder the Agent Server reads. */
async function installSkillFiles(name, filename, content, dir) {
  const target = join(dir, name);
  ensureDir(target);
  await writeFile(join(target, "SKILL.md"), content, { mode: 0o600 });
  if (filename && filename !== "SKILL.md") {
    await writeFile(join(target, filename), content, { mode: 0o600 });
  }
  // Drop an older copy of the same skill from the other folder, but only when
  // that copy is byte-identical (it is ours, not a hand-written skill).
  for (const other of SKILL_LOAD_DIRS) {
    if (other === dir) continue;
    const copy = join(other, name, "SKILL.md");
    const existing = await readFile(copy, "utf8").catch(() => null);
    if (existing === content) {
      await rm(join(other, name), { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }
  return { dir: target, ok: true };
}

async function saveMcpRecord(key, server, physical = key) {
  const state = await loadState();
  state.mcpServers = state.mcpServers ?? {};
  state.mcpServers[key] = {
    sealed: await seal(JSON.stringify(server)),
    physical,
    transport: server.transport ?? "stdio",
    description: server.description ?? "",
    addedAt: new Date().toISOString(),
  };
  await saveState(state);
}

async function dropMcpRecord(key) {
  const state = await loadState();
  const existing = state.mcpServers?.[key];
  if (existing) {
    delete state.mcpServers[key];
    await saveState(state);
  }
  return existing?.physical ?? key;
}

/** Pick a connector key on the shared Agent Server that no other account uses. */
async function chooseMcpPhysicalKey(display) {
  const state = await loadState();
  const own = state.mcpServers?.[display];
  if (own?.physical) return own.physical;
  let taken = false;
  for (const accountId of await storedAccountIds()) {
    if (accountId === currentAccount()) continue;
    const raw = await readStoredState(accountId);
    if (raw?.mcpServers?.[display]) {
      taken = true;
      break;
    }
  }
  return taken ? `${display}__${currentAccount().slice(0, 6)}` : display;
}

/* ------------------------------------------------------------------ */
/* HTTP surface                                                        */
/* ------------------------------------------------------------------ */

/** Totals from real ratings. No ratings means zero, never a seeded number. */
function ratingSummary(ratings) {
  const list = Array.isArray(ratings) ? ratings : [];
  const distribution = [0, 0, 0, 0, 0];
  let total = 0;
  for (const rating of list) {
    const stars = Math.round(Number(rating?.stars) || 0);
    if (stars < 1 || stars > 5) continue;
    distribution[stars - 1] += 1;
    total += stars;
  }
  const count = list.length;
  const average = count ? Math.round((total / count) * 10) / 10 : 0;
  const comments = list
    .filter(
      (rating) => typeof rating?.comment === "string" && rating.comment.trim(),
    )
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 8)
    .map((rating) => ({
      name: rating.name || "Anonymous",
      stars: rating.stars,
      comment: rating.comment.slice(0, 280),
      createdAt: rating.createdAt,
    }));
  return { count, average, total, distribution, comments };
}

function json(res, status, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "content-type": "application/json; charset=utf-8",
    "content-length": payload.length,
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

/* ------------------------------------------------------------------ */
/* Security helpers: rate limits, input checks, SSRF, 2FA, scans       */
/* ------------------------------------------------------------------ */

const rateBuckets = new Map();
const loginFailures = new Map();

/** Count one hit for a key. Returns false when the limit is used up. */
function allowHit(key, limit, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (rateBuckets.size > 20000) {
    for (const [name, value] of rateBuckets) {
      if (now > value.resetAt) rateBuckets.delete(name);
    }
  }
  bucket.retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return bucket.count <= limit;
}

/** Real client address. Never trusts the first X-Forwarded-For value. */
function clientIp(req) {
  const real =
    text(req.headers["cf-connecting-ip"]) || text(req.headers["x-real-ip"]);
  if (real) return real.slice(0, 80);
  const chain = String(req.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  // The last hop is the one added by our own proxy.
  if (chain.length > 0) return chain[chain.length - 1].slice(0, 80);
  return String(req.socket?.remoteAddress ?? "unknown").slice(0, 80);
}

function enforceRate(res, key, limit, windowMs) {
  if (allowHit(key, limit, windowMs)) return true;
  const bucket = rateBuckets.get(key);
  json(
    res,
    429,
    { error: "Too many requests. Wait a moment and try again." },
    {
      "retry-after": String(bucket?.retryAfter ?? Math.ceil(windowMs / 1000)),
      "x-ratelimit-limit": String(limit),
      "x-ratelimit-window": String(Math.ceil(windowMs / 1000)),
    },
  );
  return false;
}

function isPrivateAddress(hostname) {
  const host = String(hostname)
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (host === "::1" || host === "0.0.0.0" || host === "::") return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^0\./.test(host))
    return true;
  if (/^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host)) return true;
  return false;
}

/** Only http(s) URLs. Blocks localhost and private ranges unless allowed. */
function assertAllowedUrl(raw, { allowLocal = false } = {}) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error("That URL is not valid.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only http and https URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new Error("Put keys in the key field, not inside the URL.");
  }
  if (isPrivateAddress(url.hostname) && !allowLocal) {
    throw new Error("Private and localhost URLs are not allowed here.");
  }
  // The cloud metadata address is never allowed, even for local servers.
  if (url.hostname === "169.254.169.254" || /^169\.254\./.test(url.hostname)) {
    throw new Error("That URL points to a blocked address.");
  }
  return url;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}
function base32Decode(input) {
  const clean = String(input)
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}
function totpAt(secret, step) {
  const key = base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(0, 0);
  counter.writeUInt32BE(step, 4);
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    (((digest[offset] & 0x7f) << 24) |
      (digest[offset + 1] << 16) |
      (digest[offset + 2] << 8) |
      digest[offset + 3]) %
    1_000_000;
  return String(code).padStart(6, "0");
}
/** Test a 6-digit code. Accepts one step of clock drift on each side. */
export function verifyTotp(secret, code) {
  const clean = text(code);
  if (!secret || !/^\d{6}$/.test(clean)) return false;
  const step = Math.floor(Date.now() / 30_000);
  for (const drift of [-1, 0, 1]) {
    const expected = totpAt(secret, step + drift);
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) return true;
  }
  return false;
}
export function currentTotp(secret, stepOffset = 0) {
  return totpAt(secret, Math.floor(Date.now() / 30_000) + stepOffset);
}

const DANGEROUS_CONTENT = [
  /<\s*script\b/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /javascript\s*:/i,
  /\son[a-z]+\s*=/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  // eslint-disable-next-line no-control-regex -- this is a real NUL byte check
  /\u0000/,
];
/** Returns a reason when uploaded text contains an unsafe thing. */
export function scanUploadedText(content) {
  const body = String(content ?? "");
  for (const pattern of DANGEROUS_CONTENT) {
    if (pattern.test(body)) {
      return "The file contains script, active HTML or a private key. Remove it and upload again.";
    }
  }
  return null;
}

const GIT_SECRET_PATTERNS = [
  { name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "GitHub token", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
  { name: "OpenAI-style key", pattern: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: "AWS access key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Slack token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
];
const SCAN_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  "tests",
  "__tests__",
  "test",
  "spec",
  ".next",
  "out",
]);
/** Look for committed keys in a repository. Never returns the secret itself. */
async function scanRepoForSecrets(root, limitFiles = 400) {
  const findings = [];
  let seen = 0;
  async function walk(dir, depth) {
    if (depth > 6 || seen >= limitFiles) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (seen >= limitFiles) return;
      if (entry.isDirectory()) {
        if (SCAN_SKIP_DIRS.has(entry.name)) continue;
        await walk(join(dir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === ".env" || /\.(pem|key|p12|pfx)$/i.test(entry.name)) {
        findings.push({
          file: entry.name,
          kind: entry.name === ".env" ? "environment file" : "key file",
        });
      }
      const path = join(dir, entry.name);
      let info;
      try {
        info = await stat(path);
      } catch {
        continue;
      }
      if (info.size > 1_000_000) continue;
      seen += 1;
      let body;
      try {
        body = await readFile(path, "utf8");
      } catch {
        continue;
      }
      for (const rule of GIT_SECRET_PATTERNS) {
        if (rule.pattern.test(body)) {
          const relative = path.slice(root.length + 1);
          findings.push({ file: relative, kind: rule.name });
          break;
        }
      }
    }
  }
  await walk(root, 0);
  return findings.slice(0, 20);
}
/** Search a repository for a saved key in plain text. */
async function scanRepoForKey(root, plainKey) {
  if (!plainKey || plainKey.length < 8) return null;
  let checked = 0;
  async function walk(dir, depth) {
    if (depth > 5 || checked > 300) return null;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (checked > 300) return null;
      if (entry.isDirectory()) {
        if (SCAN_SKIP_DIRS.has(entry.name)) continue;
        const hit = await walk(join(dir, entry.name), depth + 1);
        if (hit) return hit;
        continue;
      }
      if (!entry.isFile()) continue;
      const path = join(dir, entry.name);
      let info;
      try {
        info = await stat(path);
      } catch {
        continue;
      }
      if (info.size > 500_000) continue;
      checked += 1;
      try {
        const body = await readFile(path, "utf8");
        if (body.includes(plainKey)) return path.slice(root.length + 1);
      } catch {
        // binary or unreadable file
      }
    }
    return null;
  }
  return await walk(root, 0);
}
/* ------------------------------------------------------------------ */
/* Zip checks: a file can be big and still safe. These checks stop zip  */
/* bombs, path tricks, links and executable files, and never trust the */
/* size that the zip header claims.                                     */
/* ------------------------------------------------------------------ */

const ZIP_DANGEROUS_EXT =
  /\.(exe|dll|bat|cmd|com|scr|ps1|vbs|vbe|jse|wsf|msi|msp|jar|so|dylib|deb|rpm|apk|lnk|reg)$/i;
const ZIP_TEXT_EXT =
  /\.(js|mjs|cjs|ts|tsx|jsx|json|md|txt|yml|yaml|py|rb|php|html|htm|css|env|xml|toml|ini|cfg|sh)$/i;

/** Read the zip central directory. Returns null when the file is not a zip. */
function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return null;
  const stop = Math.max(0, buffer.length - 65557);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= stop; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const total = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buffer.length) return null;
  const entries = [];
  let cursor = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (
      cursor + 46 > buffer.length ||
      buffer.readUInt32LE(cursor) !== 0x02014b50
    ) {
      break;
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const externalAttrs = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLen > buffer.length) break;
    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf8");
    entries.push({
      name,
      method,
      compressedSize,
      size,
      externalAttrs,
      localOffset,
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function zipEntryBytes(buffer, entry) {
  const local = entry.localOffset;
  if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) {
    throw new Error("Damaged zip file header.");
  }
  const nameLen = buffer.readUInt16LE(local + 26);
  const extraLen = buffer.readUInt16LE(local + 28);
  const start = local + 30 + nameLen + extraLen;
  const compressed = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(compressed);
  if (entry.method === 8) {
    return inflateRawSync(compressed, {
      maxOutputLength: MAX_ZIP_UNPACKED_BYTES,
    });
  }
  throw new Error("Unsupported zip compression method.");
}

/** Check a zip file for unsafe paths, links, executables and zip bombs. */
export function inspectZipBuffer(buffer) {
  const findings = [];
  const entries = readZipEntries(buffer);
  if (!entries || entries.length === 0) {
    return {
      ok: false,
      entries: 0,
      totalBytes: 0,
      findings: [
        { level: "block", message: "The file is not a valid zip archive." },
      ],
    };
  }
  if (entries.length > MAX_ZIP_ENTRIES) {
    findings.push({
      level: "block",
      message: `The zip holds ${entries.length} files. Limit is ${MAX_ZIP_ENTRIES}.`,
    });
  }
  let totalBytes = 0;
  let totalCompressed = 0;
  const seen = new Set();
  let scannedText = 0;
  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, "/");
    if (entry.name.includes("\u0000")) {
      findings.push({
        level: "block",
        entry: name,
        message: "The file name has a NUL byte.",
      });
    }
    if (
      name.startsWith("/") ||
      /^[a-zA-Z]:/.test(name) ||
      name.split("/").includes("..")
    ) {
      findings.push({
        level: "block",
        entry: name,
        message: "The path points outside the upload folder.",
      });
    }
    const mode = (entry.externalAttrs >>> 16) & 0o170000;
    if (mode === 0o120000) {
      findings.push({
        level: "block",
        entry: name,
        message: "Symbolic links are not allowed.",
      });
    }
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      findings.push({
        level: "warn",
        entry: name,
        message: "The zip holds this path twice.",
      });
    }
    seen.add(lower);
    if (/(^|\/)\.git\/hooks\//.test(lower)) {
      findings.push({
        level: "block",
        entry: name,
        message: "Git hooks can run code. Remove the .git/hooks folder.",
      });
    }
    if (!name.endsWith("/") && ZIP_DANGEROUS_EXT.test(lower)) {
      findings.push({
        level: "block",
        entry: name,
        message: "Executable and system files are not allowed.",
      });
    }
    if (
      entry.size === 0xffffffff ||
      entry.compressedSize === 0xffffffff ||
      entry.localOffset === 0xffffffff
    ) {
      findings.push({
        level: "block",
        entry: name,
        message: "Zip64 entries are too large to check safely.",
      });
      continue;
    }
    totalBytes += entry.size;
    totalCompressed += entry.compressedSize;
    // Read small text entries and warn when a key sits inside the zip.
    if (
      scannedText < 40 &&
      entry.size > 0 &&
      entry.size <= 1_000_000 &&
      ZIP_TEXT_EXT.test(lower) &&
      !findings.some((item) => item.level === "block")
    ) {
      scannedText += 1;
      try {
        const body = zipEntryBytes(buffer, entry).toString("utf8");
        for (const rule of GIT_SECRET_PATTERNS) {
          if (rule.pattern.test(body)) {
            findings.push({
              level: "warn",
              entry: name,
              message: `The file holds a value that looks like a ${rule.name}. Rotate it and remove it.`,
            });
            break;
          }
        }
      } catch {
        findings.push({
          level: "warn",
          entry: name,
          message: "This file could not be unpacked for the content check.",
        });
      }
    }
  }
  if (totalBytes > MAX_ZIP_UNPACKED_BYTES) {
    findings.push({
      level: "block",
      message: `The zip unpacks to ${Math.round(totalBytes / 1048576)} MB. Limit is ${Math.round(MAX_ZIP_UNPACKED_BYTES / 1048576)} MB.`,
    });
  }
  const ratio =
    totalCompressed > 0
      ? totalBytes / totalCompressed
      : totalBytes > 0
        ? Infinity
        : 1;
  if (
    (totalBytes > 1024 * 1024 && ratio > MAX_ZIP_RATIO) ||
    (totalCompressed === 0 && totalBytes > 1024 * 1024)
  ) {
    findings.push({
      level: "block",
      message:
        "The zip looks like a zip bomb: a small file that grows very large.",
    });
  }
  return {
    ok: !findings.some((item) => item.level === "block"),
    entries: entries.length,
    totalBytes,
    findings,
  };
}

/** Unpack a zip that passed inspectZipBuffer into one empty folder. */
async function extractZipBuffer(buffer, destDir) {
  const entries = readZipEntries(buffer);
  if (!entries || entries.length === 0) {
    throw new Error("The file is not a valid zip archive.");
  }
  ensureDir(destDir);
  let files = 0;
  let bytes = 0;
  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, "/");
    if (!name || name.endsWith("/")) continue;
    if (
      name.startsWith("/") ||
      /^[a-zA-Z]:/.test(name) ||
      name.split("/").includes("..") ||
      name.includes("\u0000")
    ) {
      throw new Error("Unsafe path in zip.");
    }
    const mode = (entry.externalAttrs >>> 16) & 0o170000;
    if (mode === 0o120000) throw new Error("Symbolic links are not allowed.");
    if (ZIP_DANGEROUS_EXT.test(name)) {
      throw new Error(`Executable file not allowed: ${name}`);
    }
    if (entry.size > MAX_ZIP_UNPACKED_BYTES) {
      throw new Error("A zip entry is too large.");
    }
    const content = zipEntryBytes(buffer, entry);
    if (content.length > MAX_ZIP_UNPACKED_BYTES) {
      throw new Error("A zip entry is too large.");
    }
    bytes += content.length;
    if (bytes > MAX_ZIP_UNPACKED_BYTES) {
      throw new Error("The zip unpacks to too many bytes.");
    }
    const target = resolve(destDir, name);
    if (target === destDir || !target.startsWith(`${destDir}${sep}`)) {
      throw new Error("Unsafe path in zip.");
    }
    ensureDir(dirname(target));
    await writeFile(target, content, { mode: 0o600 });
    files += 1;
  }
  return { files, bytes };
}

/** Build a zip of one repository folder for download. */
function runZip(args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn("zip", args, { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (cause) =>
      resolvePromise({ code: 1, stdout, stderr: cause.message }),
    );
    child.on("close", (code) =>
      resolvePromise({ code: code ?? 1, stdout, stderr }),
    );
  });
}

/* ------------------------------------------------------------------ */
/* Static security scan: finds likely bugs and secrets. It reports    */
/* where and why, and never echoes the secret value.                  */
/* ------------------------------------------------------------------ */

const RISK_RULES = [
  {
    id: "code-execution",
    severity: "high",
    message: "Dynamic code runs text as code. Use a fixed lookup instead.",
    pattern: /\beval\s*\(|\bnew\s+Function\s*\(/,
  },
  {
    id: "shell-injection",
    severity: "high",
    message: "A shell command is built from a variable. Use an argument list.",
    pattern: /\b(exec|execSync|spawnSync)\s*\(\s*[^)\n]*\$\{/,
  },
  {
    id: "sql-injection",
    severity: "medium",
    message: "SQL text is joined with a value. Use bound parameters.",
    pattern: /\b(SELECT|INSERT|UPDATE|DELETE)\b[^`'"\n]*(\$\{|["']\s*\+)/i,
  },
  {
    id: "xss-sink",
    severity: "medium",
    message: "Raw HTML is written into the page. Escape the value first.",
    pattern: /dangerouslySetInnerHTML|\.innerHTML\s*=/,
  },
  {
    id: "tls-disabled",
    severity: "high",
    message: "TLS checks are turned off. Keep certificate checks on.",
    pattern:
      /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0/,
  },
  {
    id: "weak-hash",
    severity: "low",
    message: "MD5 or SHA1 is weak for passwords and signatures.",
    pattern: /createHash\(\s*["'](md5|sha1)["']\s*\)/i,
  },
  {
    id: "open-cors",
    severity: "medium",
    message: "Any website can read this response.",
    pattern: /Access-Control-Allow-Origin["']?\s*[:=,]\s*["']\*/,
  },
];

/** Scan a repository for likely bugs and secrets. No secret text is returned. */
async function scanRepoForRisks(root, limitFiles = 500) {
  const findings = [];
  let scanned = 0;
  let capped = false;
  async function walk(dir, depth) {
    if (depth > 8 || scanned >= limitFiles || capped) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (scanned >= limitFiles || capped) return;
      if (entry.isDirectory()) {
        if (SCAN_SKIP_DIRS.has(entry.name)) continue;
        await walk(join(dir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const path = join(dir, entry.name);
      let info;
      try {
        info = await stat(path);
      } catch {
        continue;
      }
      if (info.size > 400_000) continue;
      scanned += 1;
      let body;
      try {
        body = await readFile(path, "utf8");
      } catch {
        continue;
      }
      if (body.includes("\u0000")) continue;
      const file = path
        .slice(root.length + 1)
        .split(sep)
        .join("/");
      const lines = body.split(/\r?\n/);
      for (const rule of RISK_RULES) {
        for (let index = 0; index < lines.length; index += 1) {
          const trimmed = lines[index].trim();
          // Skip comment lines to cut false positives.
          if (
            trimmed.startsWith("//") ||
            trimmed.startsWith("#") ||
            trimmed.startsWith("*") ||
            trimmed.startsWith("/*")
          ) {
            continue;
          }
          if (rule.pattern.test(lines[index])) {
            findings.push({
              file,
              line: index + 1,
              rule: rule.id,
              severity: rule.severity,
              message: rule.message,
            });
            if (findings.length >= 150) {
              capped = true;
              return;
            }
          }
        }
      }
      for (const rule of GIT_SECRET_PATTERNS) {
        if (!rule.pattern.test(body)) continue;
        for (let index = 0; index < lines.length; index += 1) {
          if (rule.pattern.test(lines[index])) {
            findings.push({
              file,
              line: index + 1,
              rule: "hard-coded-secret",
              severity: "high",
              message: `This line looks like a ${rule.name}. Remove it and rotate the key.`,
            });
            break;
          }
        }
        if (findings.length >= 150) {
          capped = true;
          return;
        }
      }
    }
  }
  await walk(root, 0);
  const files = await scanRepoForSecrets(root);
  for (const item of files) {
    findings.push({
      file: item.file,
      line: 0,
      rule: "secret-file",
      severity: "high",
      message: `This file may hold a secret (${item.kind}). Keep it out of the repository.`,
    });
  }
  const summary = { high: 0, medium: 0, low: 0 };
  for (const item of findings) summary[item.severity] += 1;
  return {
    filesScanned: scanned,
    findings: findings.slice(0, 150),
    summary,
  };
}

/** Hide the real home folder before a path goes to the browser. */
function safePath(value) {
  const home = homedir();
  return String(value).split(home).join("~");
}

async function readRawBody(req, limitBytes) {
  return await new Promise((resolvePromise, reject) => {
    let size = 0;
    let finished = false;
    const chunks = [];
    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
    };
    const onData = (chunk) => {
      if (finished) return;
      size += chunk.length;
      if (size > limitBytes) {
        finished = true;
        cleanup();
        const error = new Error(
          `The upload is larger than the ${Math.round(limitBytes / (1024 * 1024))} MB limit.`,
        );
        error.status = 413;
        reject(error);
        // Keep the socket open so the 413 answer still reaches the browser.
        if (typeof req.resume === "function") req.resume();
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (finished) return;
      finished = true;
      cleanup();
      resolvePromise(Buffer.concat(chunks));
    };
    const onError = (cause) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(cause);
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

async function readBody(req, limitBytes = 4 * 1024 * 1024) {
  return (await readRawBody(req, limitBytes)).toString("utf8");
}

async function readJson(req) {
  const raw = await readBody(req, 2 * 1024 * 1024);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("The request body is not valid JSON.");
  }
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin GET fetches send no Origin
  try {
    const originHost = new URL(origin).host;
    // A preview proxy can rewrite Host, so also trust the forwarded host and
    // the browser's own same-origin signal on POST.
    const forwarded = String(req.headers["x-forwarded-host"] ?? "")
      .split(",")[0]
      .trim();
    if (originHost === req.headers.host) return true;
    if (forwarded && originHost === forwarded) return true;
    return String(req.headers["sec-fetch-site"] ?? "") === "same-origin";
  } catch {
    return false;
  }
}

/**
 * @param {{backendUrl: string, sessionKey: string, projectRoot: string}} options
 */
export function createControlPlane({ backendUrl, sessionKey, projectRoot }) {
  ensureDir(STATE_DIR);
  ensureDir(SKILLS_DIR);
  ensureDir(REPO_DIR);
  ensureDir(ACCOUNTS_DIR);
  const ctx = { backendUrl, sessionKey, projectRoot };
  const signIn = createSignIn(loadSignInConfig(STATE_DIR));
  const localModel = createLocalModel({
    supervised: process.env.EVERCODE_RUNS_LOCAL_MODEL === "1",
  });

  async function saveLoops(accountId) {
    const state = await loadState();
    state.loops = loops.forAccount(accountId).map(loops.stored);
    await saveState(state);
  }

  const loops = createLoopEngine({
    startRun: (loop) => startLoopRun(loop, ctx),
    checkRun: (run) => loopRunOutcome(run, ctx),
    stopRun: (run) =>
      run.kind === "swarm"
        ? stopSwarm(backendUrl, sessionKey, run.id)
        : interruptConversation(backendUrl, sessionKey, run.id),
    save: saveLoops,
    log: appendActivity,
    // Each run uses the keys, projects and activity log of its own account.
    inAccount: (accountId, work) => accountStore.run(accountId, work),
    limits: {
      runsPerDay: MAX_LOOP_RUNS_PER_DAY,
      failuresBeforeSlowdown: MAX_LOOP_FAILURES,
      runTimeoutMs: LOOP_RUN_TIMEOUT_MS,
      pollMs: LOOP_POLL_MS,
    },
  });

  // Everything a user saved comes back after a restart, for each account:
  // loops keep their schedule, swarms keep watching their real conversations,
  // uploaded connectors are installed again, and uploaded skills are written
  // back to the folders the Agent Server reads. Each account restores in its
  // own context, so one account never touches another account's secrets.
  void (async () => {
    await clearExposedKey(backendUrl, sessionKey).catch((cause) =>
      console.error(`[evercode] settings cleanup failed: ${cause.message}`),
    );
    let accountIds = [ROOT_ACCOUNT];
    try {
      accountIds = await storedAccountIds();
    } catch (cause) {
      console.error(
        `[evercode] could not list stored accounts: ${cause.message}`,
      );
    }

    for (const accountId of accountIds) {
      try {
        await accountStore.run(accountId, async () => {
          const state = await loadState();

          for (const saved of state.swarms ?? []) {
            const run = { ...saved, accountId };
            swarmRuns.set(run.id, run);
            if (run.status === "running") {
              void finishSwarm({ backendUrl, sessionKey, id: run.id });
            }
          }

          for (const saved of state.loops) loops.add(accountId, saved);

          const savedServers = Object.entries(state.mcpServers ?? {});
          if (savedServers.length > 0) {
            const settings = await agent(
              backendUrl,
              sessionKey,
              "/api/settings",
            ).catch(() => null);
            const known = settings?.agent_settings?.mcp_config ?? {};
            for (const [key, record] of savedServers) {
              const physical = record?.physical ?? key;
              if (known && physical in known) continue;
              try {
                const server = JSON.parse(await open(record.sealed));
                await agent(
                  backendUrl,
                  sessionKey,
                  `/api/settings/mcp/${encodeURIComponent(physical)}`,
                  { method: "POST", body: server },
                );
                await appendActivity({
                  kind: "mcp",
                  title: `Connector restored: ${key}`,
                  detail: "Installed again after a server restart.",
                  status: "ok",
                });
              } catch (cause) {
                await appendActivity({
                  kind: "mcp",
                  title: `Connector restore failed: ${key}`,
                  detail: cause.message,
                  status: "failed",
                });
              }
            }
          }

          for (const skill of state.skills ?? []) {
            const storageName = skill.storageName || skill.name;
            const present = await Promise.all(
              SKILL_LOAD_DIRS.map((dir) =>
                stat(join(dir, storageName, "SKILL.md")).catch(() => null),
              ),
            );
            if (present.some(Boolean)) continue;
            try {
              const content = await readFile(
                join(skillsRoot(), storageName, "SKILL.md"),
                "utf8",
              );
              const skillDir = await chooseSkillDir(backendUrl, sessionKey);
              await installSkillFiles(
                storageName,
                skill.filename,
                content,
                skillDir,
              );
            } catch {
              // The stored copy is gone; the skills list still shows it so it can
              // be removed from the page.
            }
          }
        });
      } catch (cause) {
        console.error(
          `[evercode] restore failed for an account: ${cause.message}`,
        );
      }
    }
  })();

  async function authorized(req) {
    if (!originAllowed(req)) return false;
    const header = req.headers["x-session-api-key"];
    const bearer = String(req.headers.authorization ?? "").replace(
      /^Bearer\s+/i,
      "",
    );
    const provided =
      text(Array.isArray(header) ? header[0] : header) || text(bearer);
    return Boolean(sessionKey) && provided === sessionKey;
  }

  async function providersPayload() {
    const state = await loadState();
    return await Promise.all(
      state.providers.map(async (provider) => ({
        ...providerView(provider),
        secret: "sealed",
        health: await probeKey(provider),
      })),
    );
  }

  async function statePayload(account) {
    const state = await loadState();
    const accountId = currentAccount();
    const settings = await agent(backendUrl, sessionKey, "/api/settings").catch(
      () => null,
    );
    return {
      account: account
        ? {
            id: account.id,
            email: account.email,
            name: account.name,
            provider: account.provider,
          }
        : null,
      providers: await providersPayload(),
      providerCatalog: PROVIDER_CATALOG.filter((entry) => !entry.managed),
      skills: state.skills,
      connectors: Object.keys(state.mcpServers ?? {}),
      ratings: ratingSummary(state.ratings),
      aiAgentConnectors: AI_AGENT_CONNECTORS,
      subagents: subagentRoster(),
      swarmPresets: SWARM_PRESETS.map((preset) => ({
        id: preset.id,
        label: preset.label,
        description: preset.description,
        size: preset.roles.length,
      })),
      localProviders: PROVIDER_CATALOG.filter(
        (entry) => entry.local && !entry.managed,
      ).map((entry) => ({
        id: entry.id,
        label: entry.label,
        model: entry.model,
        baseUrl: entry.baseUrl,
      })),
      limits: {
        maxSwarmWorkers: MAX_SWARM_WORKERS,
        maxLoopWorkers: MAX_LOOP_WORKERS,
        maxActiveSwarms: MAX_ACTIVE_SWARMS,
        maxActiveLoops: MAX_ACTIVE_LOOPS,
        maxLoopRunsPerDay: MAX_LOOP_RUNS_PER_DAY,
        freeOnly: FREE_ONLY,
        apiRatePerMinute: API_RATE_LIMIT,
      },
      alerts: state.alerts ?? { keyLeakAlerts: true, keyLimitAlerts: true },
      activity: state.activity.slice(0, 120),
      loops: loops.forAccount(accountId).map(publicLoop),
      swarms: [...swarmRuns.values()]
        .filter((run) => (run.accountId ?? ROOT_ACCOUNT) === accountId)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, 10)
        .map((run) => ({ ...run, workers: run.workers ?? [] })),
      agent: {
        online: Boolean(settings),
        llmKeySet: settings?.llm_api_key_is_set === true,
      },
      paths: {
        state: safePath(DB_FILE),
        repos: safePath(repoRoot()),
        skills: safePath(skillsRoot()),
        skillLoadDirs: SKILL_LOAD_DIRS.map(safePath),
      },
    };
  }

  async function handleMcpUpload(payload) {
    const servers =
      payload?.mcpServers && typeof payload.mcpServers === "object"
        ? payload.mcpServers
        : payload?.servers && typeof payload.servers === "object"
          ? payload.servers
          : null;
    if (!servers) throw new Error("The file has no mcpServers map.");

    const installed = [];
    for (const [key, raw] of Object.entries(servers)) {
      const clean =
        String(key)
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 64) || `server_${installed.length}`;
      let checkedUrl = null;
      if (raw && typeof raw === "object" && typeof raw.url === "string") {
        try {
          checkedUrl = assertAllowedUrl(raw.url, {
            allowLocal: true,
          }).toString();
        } catch (cause) {
          installed.push({ key: clean, ok: false, error: cause.message });
          continue;
        }
      }
      const server =
        raw && typeof raw === "object" && typeof raw.command === "string"
          ? {
              transport: "stdio",
              command: raw.command.slice(0, 300),
              ...(Array.isArray(raw.args)
                ? { args: raw.args.map(String).slice(0, 40) }
                : {}),
              ...(raw.env && typeof raw.env === "object"
                ? { env: raw.env }
                : {}),
              ...(typeof raw.description === "string"
                ? { description: raw.description.slice(0, 200) }
                : {}),
            }
          : raw && typeof raw === "object" && typeof raw.url === "string"
            ? {
                transport:
                  raw.transport === "sse"
                    ? "sse"
                    : raw.type === "sse"
                      ? "sse"
                      : "http",
                url: checkedUrl,
                ...(raw.headers && typeof raw.headers === "object"
                  ? { headers: raw.headers }
                  : {}),
                ...(typeof raw.description === "string"
                  ? { description: raw.description.slice(0, 200) }
                  : {}),
              }
            : null;
      if (!server) {
        installed.push({
          key: clean,
          ok: false,
          error: "No command or url in this entry.",
        });
        continue;
      }
      try {
        // Two accounts can use the same connector name. The second one gets a
        // private key on the shared Agent Server instead of overwriting the first.
        const physical = await chooseMcpPhysicalKey(clean);
        try {
          await agent(
            backendUrl,
            sessionKey,
            `/api/settings/mcp/${encodeURIComponent(physical)}`,
            {
              method: "POST",
              body: server,
            },
          );
        } catch (cause) {
          // Uploading a file that names an existing connector should update it,
          // not fail.
          if (!/already exists/i.test(cause.message)) throw cause;
          await agent(
            backendUrl,
            sessionKey,
            `/api/settings/mcp/${encodeURIComponent(physical)}`,
            {
              method: "PATCH",
              body: server,
            },
          );
        }
        const test = await agent(backendUrl, sessionKey, "/api/mcp/test", {
          method: "POST",
          body: {
            name: physical,
            server: {
              ...server,
              type:
                server.transport === "stdio"
                  ? "stdio"
                  : server.transport === "sse"
                    ? "sse"
                    : "shttp",
            },
            timeout: 20,
          },
          timeoutMs: 30_000,
        }).catch((cause) => ({ ok: false, error: cause.message }));
        // Keep our own sealed copy, so a restart can install it again.
        await saveMcpRecord(clean, server, physical);
        const working = test?.ok !== false && !test?.error;
        installed.push({
          key: clean,
          ok: true,
          working,
          tools: test?.tools ?? [],
          error: working
            ? null
            : (test?.error ?? "The handshake did not answer."),
        });
      } catch (cause) {
        installed.push({ key: clean, ok: false, error: cause.message });
      }
    }

    await appendActivity({
      kind: "mcp",
      title: `Installed ${installed.filter((item) => item.ok).length} MCP connector(s)`,
      detail: installed.map((item) => item.key).join(", "),
      status: "done",
    });
    return { installed };
  }

  async function handleSkillsUpload(payload) {
    const name = text(payload?.name)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    if (!name) throw new Error("Give the skill a name.");
    const rawFilename = text(payload?.filename) || "SKILL.md";
    if (/[\\/]|\.\./.test(rawFilename))
      throw new Error("The file name cannot contain a path.");
    if (!/\.(md|markdown|txt|json|ya?ml)$/i.test(rawFilename)) {
      throw new Error(
        "Only text files are allowed for skills: .md, .txt, .json or .yaml.",
      );
    }
    const filename = rawFilename;
    const raw = typeof payload?.content === "string" ? payload.content : "";
    if (!raw.trim()) throw new Error("The skill file is empty.");
    if (Buffer.byteLength(raw, "utf8") > MAX_SKILL_BYTES) {
      throw new Error("The skill file is larger than 512 KB.");
    }
    const unsafe = scanUploadedText(raw);
    if (unsafe) throw new Error(unsafe);
    const content = ensureSkillFrontMatter(
      name,
      raw,
      text(payload?.description) || raw.split("\n")[0],
    );

    // Each account gets its own folder in the skill load path, so the same
    // skill name in two accounts does not overwrite the other account's file.
    const storageName = `${name}--${currentAccount().slice(0, 8)}`;
    const dir = join(skillsRoot(), storageName);
    ensureDir(dir);
    const safeFile = filename.replace(/[^a-zA-Z0-9._-]+/g, "-") || "SKILL.md";
    await writeFile(join(dir, "SKILL.md"), content, { mode: 0o600 });
    if (safeFile !== "SKILL.md") {
      await writeFile(join(dir, safeFile), content, { mode: 0o600 });
    }
    // Put it where the Agent Server really reads personal skills.
    const skillDir = await chooseSkillDir(backendUrl, sessionKey);
    const installed = [
      await installSkillFiles(storageName, safeFile, content, skillDir).catch(
        (cause) => ({
          dir: join(skillDir, storageName),
          ok: false,
          error: cause.message,
        }),
      ),
    ];
    const liveDirs = installed
      .filter((item) => item.ok)
      .map((item) => item.dir);
    if (liveDirs.length === 0) {
      throw new Error(
        `The skill was not installed: ${installed.map((item) => item.error).join("; ")}`,
      );
    }

    // Ask the Agent Server whether it can see the skill now.
    const listed = await listAgentSkills(backendUrl, sessionKey);
    const agentSeesSkill = listed
      ? listed.some((item) => String(item?.name ?? "").toLowerCase() === name)
      : null;

    const state = await loadState();
    state.skills = state.skills.filter((skill) => skill.name !== name);
    state.skills.unshift({
      name,
      storageName,
      filename: safeFile,
      path: join(dir, safeFile),
      installedDirs: liveDirs,
      agentSeesSkill,
      bytes: content.length,
      createdAt: new Date().toISOString(),
      preview: content.slice(0, 240),
    });
    await saveState(state);
    await appendActivity({
      kind: "skill",
      title: `Skill installed: ${name}`,
      detail: `${safeFile} · ${content.length} bytes · ${liveDirs.join(", ")}`,
      status: "done",
    });
    return { skill: state.skills[0], installed };
  }

  async function handleAccounts(pathname, req, res, method) {
    const body = method === "POST" ? await readJson(req) : {};
    const now = Date.now();

    const publicAccount = (account) => ({
      id: account.id,
      email: account.email,
      name: account.name,
      provider: account.provider,
      createdAt: account.createdAt,
      totpEnabled: account.totpEnabled === true,
    });
    const signedInAccount = async () => {
      const resolved = await resolveAccount(req);
      const found = resolved ? await getAccountById(resolved.id) : null;
      if (!found) throw new Error("Sign in first.");
      return found;
    };
    const issueToken = async (account) => {
      const token = randomBytes(32).toString("hex");
      await insertSession(
        hashToken(token),
        account.id,
        now + ACCOUNT_SESSION_TTL_MS,
      );
      return token;
    };
    const emailRule = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const passphraseMatches = (account, passphrase) => {
      const expected = Buffer.from(account.passHash, "hex");
      const given = Buffer.from(
        hashSecret(passphrase ?? "", account.salt),
        "hex",
      );
      return (
        expected.length === given.length && timingSafeEqual(expected, given)
      );
    };
    const totpMatches = async (account, code) => {
      if (!account.totpEnabled) return true;
      const secret = await open(account.totpSecret).catch(() => "");
      return verifyTotp(secret, code);
    };
    const assertNotLocked = (email) => {
      const lock = loginFailures.get(email);
      if (lock && lock.until > now) {
        const minutes = Math.ceil((lock.until - now) / 60_000);
        throw new Error(
          `Too many wrong passphrases. Try again in ${minutes} minute(s).`,
        );
      }
    };
    const countFailure = (email) => {
      const current = loginFailures.get(email) ?? { count: 0, until: 0 };
      current.count += 1;
      if (current.count >= LOGIN_FAILURE_LIMIT) {
        current.until = now + LOGIN_LOCK_MS;
        current.count = 0;
      }
      loginFailures.set(email, current);
    };

    // Optional bot check. It runs only when TURNSTILE_SECRET_KEY is set, so
    // local and self-hosted installs keep working without a Cloudflare key.
    const verifyTurnstile = async (body) => {
      const secret = text(process.env.TURNSTILE_SECRET_KEY);
      if (!secret) return;
      const token = text(body?.turnstileToken);
      if (!token)
        throw new Error("Complete the human check before you continue.");
      const form = new URLSearchParams({
        secret,
        response: token,
        remoteip: clientIp(req),
      });
      const { response, json: result } = await fetchJson(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        },
      );
      if (!response.ok || result?.success !== true) {
        throw new Error(
          "The human check failed. Reload the page and try again.",
        );
      }
    };

    if (pathname === "/evercode/api/accounts/register" && method === "POST") {
      await verifyTurnstile(body);
      const email = text(body.email).toLowerCase();
      const passphrase = String(body.passphrase ?? "");
      if (!emailRule.test(email))
        throw new Error("Enter a valid email address.");
      if (email.length > 254)
        throw new Error("That email address is too long.");
      if (passphrase.length < 8)
        throw new Error("Use at least 8 characters for the passphrase.");
      if (passphrase.length > 200)
        throw new Error("That passphrase is too long.");
      if (body.ageConfirmed !== true) {
        throw new Error(
          `Confirm that you are ${MIN_AGE_YEARS} or older to create an account.`,
        );
      }
      if (await getAccountByEmail(email)) {
        throw new Error(
          "An account with this email already exists on this server. Sign in instead.",
        );
      }
      const salt = randomBytes(16).toString("hex");
      const account = {
        id: randomUUID(),
        email,
        name: (text(body.name) || email.split("@")[0]).slice(0, 80),
        provider: "email",
        salt,
        passHash: hashSecret(passphrase, salt),
        ageConfirmedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      await insertAccount(account);
      const token = await issueToken(account);
      json(res, 200, { account: publicAccount(account), token });
      return;
    }

    if (pathname === "/evercode/api/accounts/login" && method === "POST") {
      await verifyTurnstile(body);
      const email = text(body.email).toLowerCase();
      const passphrase = String(body.passphrase ?? "");
      if (!emailRule.test(email))
        throw new Error("Enter a valid email address.");
      assertNotLocked(email);
      const account = await getAccountByEmail(email);
      if (!account || !passphraseMatches(account, passphrase)) {
        countFailure(email);
        // Same answer for a missing account and a wrong passphrase.
        throw new Error("The email or passphrase is wrong.");
      }
      if (!(await totpMatches(account, body.totp))) {
        throw new Error("Enter the 6-digit code from your authenticator app.");
      }
      loginFailures.delete(email);
      const token = await issueToken(account);
      json(res, 200, { account: publicAccount(account), token });
      return;
    }

    if (pathname === "/evercode/api/accounts/logout" && method === "POST") {
      const token = text(req.headers["x-evercode-account-token"]);
      if (token) {
        await removeSession(hashToken(token));
      }
      json(res, 200, { ok: true });
      return;
    }

    if (pathname === "/evercode/api/accounts/2fa/setup" && method === "POST") {
      const account = await signedInAccount();
      if (account.totpEnabled)
        throw new Error("Two-factor sign-in is already on.");
      const secret = base32Encode(randomBytes(20));
      account.totpPending = await seal(secret);
      await updateAccount(account);
      const label = encodeURIComponent(`smartoai.agents:${account.email}`);
      json(res, 200, {
        secret,
        otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=smartoai.agents&algorithm=SHA1&digits=6&period=30`,
      });
      return;
    }

    if (pathname === "/evercode/api/accounts/2fa/enable" && method === "POST") {
      const account = await signedInAccount();
      if (!account.totpPending)
        throw new Error("Start the two-factor setup first.");
      const secret = await open(account.totpPending);
      if (!verifyTotp(secret, body.code)) {
        throw new Error(
          "That code is not valid. Check the time on your device and try again.",
        );
      }
      account.totpSecret = account.totpPending;
      account.totpEnabled = true;
      delete account.totpPending;
      await updateAccount(account);
      await appendActivity({
        kind: "account",
        title: "Two-factor sign-in turned on",
        detail: account.email,
        status: "done",
      });
      json(res, 200, { account: publicAccount(account) });
      return;
    }

    if (
      pathname === "/evercode/api/accounts/2fa/disable" &&
      method === "POST"
    ) {
      const account = await signedInAccount();
      let secret = "";
      try {
        secret = await open(account.totpSecret);
      } catch {
        secret = "";
      }
      if (!verifyTotp(secret, body.code)) {
        throw new Error("Enter a current 6-digit code to turn two-factor off.");
      }
      account.totpEnabled = false;
      delete account.totpSecret;
      await updateAccount(account);
      json(res, 200, { account: publicAccount(account) });
      return;
    }

    if (pathname === "/evercode/api/accounts/delete" && method === "POST") {
      const account = await signedInAccount();
      const hasPassphrase = !["guest", "google", "apple"].includes(
        account.provider,
      );
      if (hasPassphrase && !passphraseMatches(account, body.passphrase)) {
        throw new Error("The passphrase does not match. Nothing was deleted.");
      }
      if (!(await totpMatches(account, body.totp))) {
        throw new Error("Enter the 6-digit code from your authenticator app.");
      }
      await deleteAccountRow(account.id);
      stateCache.delete(account.id);
      for (const loop of loops.forAccount(account.id)) await loops.remove(loop);
      for (const [id, run] of swarmRuns) {
        if (run.accountId === account.id) swarmRuns.delete(id);
      }
      // Remove this account's files: repos and skills.
      await rm(join(ACCOUNTS_DIR, account.id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      json(res, 200, { deleted: true });
      return;
    }

    if (pathname === "/evercode/api/accounts/guest" && method === "POST") {
      await verifyTurnstile(body);
      const id = randomUUID();
      const salt = randomBytes(16).toString("hex");
      const account = {
        id,
        email: `guest-${id.slice(0, 8)}@local`,
        name: "Guest",
        provider: "guest",
        salt,
        passHash: hashSecret(randomBytes(24).toString("hex"), salt),
        createdAt: new Date().toISOString(),
      };
      await insertAccount(account);
      const token = await issueToken(account);
      json(res, 200, { account: publicAccount(account), token });
      return;
    }

    if (pathname === "/evercode/api/accounts/oauth" && method === "GET") {
      json(res, 200, signIn.available);
      return;
    }

    if (
      pathname === "/evercode/api/accounts/oauth/start" &&
      method === "POST"
    ) {
      json(res, 200, signIn.start(body.provider, req.headers.origin));
      return;
    }

    if (
      pathname === "/evercode/api/accounts/oauth/finish" &&
      method === "POST"
    ) {
      const { identity, keep } = signIn.redeem(body.ticket, body.browserKey);
      const { email, label, provider } = identity;
      // The page asks for the missing value and sends the ticket again.
      const askFor = (needs, message) => {
        keep();
        json(res, 200, { needs, message });
      };
      let account = await getAccountByIdentity(identity);
      const isNew = !account;
      let isTakenOver = false;
      if (isNew) {
        if (!identity.emailVerified || !emailRule.test(email)) {
          throw new Error(
            `${label} did not confirm an email address for this account.`,
          );
        }
        account = await getAccountByEmail(email);
      }
      if (isNew && account) {
        // An equal email is no proof: passphrase accounts never confirm theirs.
        if (account.provider === "email") {
          assertNotLocked(email);
          if (!passphraseMatches(account, body.passphrase)) {
            if (body.passphrase) countFailure(email);
            askFor(
              "passphrase",
              `You already have an account for ${email} here. Enter its passphrase once to connect ${label}.`,
            );
            return;
          }
          loginFailures.delete(email);
        } else if (
          account.provider === provider &&
          !(await isLinked(account.id))
        ) {
          // Made before this server checked who the person is.
          isTakenOver = true;
        } else {
          const owner = account.provider === "apple" ? "Apple" : "Google";
          throw new Error(
            `The account for ${email} was made with ${owner}. Use "Continue with ${owner}".`,
          );
        }
      }
      if (account && !(await totpMatches(account, body.totp))) {
        askFor("totp", "Enter the 6-digit code from your authenticator app.");
        return;
      }
      if (!account || isTakenOver) {
        // Nobody knows this passphrase, so only the provider opens the account.
        const salt = randomBytes(16).toString("hex");
        const passHash = hashSecret(randomBytes(24).toString("hex"), salt);
        if (account) {
          delete account.deviceHash;
          Object.assign(account, { salt, passHash });
          await updateAccount(account);
          await removeSessions(account.id);
        } else {
          account = {
            id: randomUUID(),
            email,
            name: (identity.name || email.split("@")[0]).slice(0, 80),
            provider,
            salt,
            passHash,
            // The sign-in buttons say that going on confirms the age.
            ageConfirmedAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          };
          await insertAccount(account);
        }
      }
      if (isNew) await linkIdentity(identity, account.id);
      const token = await issueToken(account);
      json(res, 200, { account: publicAccount(account), token });
      return;
    }

    if (pathname === "/evercode/api/accounts/me" && method === "GET") {
      const account = await resolveAccount(req);
      if (!account) {
        json(res, 401, {
          error: "Sign in to your smartoai.agents account to continue.",
        });
        return;
      }
      json(res, 200, { account: publicAccount(account) });
      return;
    }

    json(res, 404, { error: `No account route for ${pathname}.` });
  }

  async function handleRoute(pathname, req, res, url, account = null) {
    const method = req.method ?? "GET";

    // The landing page reads the real rating totals before sign-in. It is a
    // public count of real ratings, nothing private.
    if (pathname === "/evercode/api/ratings" && method === "GET") {
      if (!enforceRate(res, `ratings:${clientIp(req)}`, 240, 60_000)) return;
      if (ratingsCache && Date.now() - ratingsCache.at < 2000) {
        json(res, 200, ratingsCache.value, {
          "cache-control": "public, max-age=15",
        });
        return;
      }
      const state = await loadState();
      const value = ratingSummary(state.ratings);
      ratingsCache = { at: Date.now(), value };
      json(res, 200, value, {
        "cache-control": "public, max-age=15",
      });
      return;
    }

    if (!(await authorized(req))) {
      json(res, 401, {
        error: "Missing or wrong session key for this server.",
      });
      return;
    }

    if (pathname === "/evercode/api/ratings" && method === "POST") {
      const body = await readJson(req);
      const stars = Math.round(Number(body.stars));
      if (!Number.isFinite(stars) || stars < 1 || stars > 5) {
        throw new Error("Pick a star rating from 1 to 5.");
      }
      const client = text(body.client).slice(0, 80);
      if (client.length < 8) throw new Error("A rating needs a browser id.");
      const comment = text(body.comment).slice(0, 500);
      const name = text(body.name).slice(0, 60);
      const state = await loadState();
      state.ratings = Array.isArray(state.ratings) ? state.ratings : [];
      const existing = state.ratings.find((rating) => rating.client === client);
      if (existing) {
        existing.stars = stars;
        existing.comment = comment;
        existing.name = name;
        existing.updatedAt = new Date().toISOString();
      } else {
        state.ratings.push({
          id: randomUUID(),
          client,
          stars,
          comment,
          name,
          createdAt: new Date().toISOString(),
        });
        await appendActivity({
          kind: "rating",
          title: `New rating: ${stars} of 5 stars`,
          detail: comment ? comment.slice(0, 160) : "No comment.",
          status: "done",
        });
      }
      await saveState(state);
      ratingsCache = null;
      json(res, 200, { ...ratingSummary(state.ratings), yours: stars });
      return;
    }

    if (pathname === "/evercode/api/state" && method === "GET") {
      json(res, 200, await statePayload(account));
      return;
    }

    if (pathname === "/evercode/api/alerts" && method === "GET") {
      const state = await loadState();
      json(res, 200, {
        settings: state.alerts ?? { keyLeakAlerts: true, keyLimitAlerts: true },
        alerts: state.activity
          .filter((item) => item.kind === "alert")
          .slice(0, 30),
      });
      return;
    }

    if (pathname === "/evercode/api/alerts" && method === "POST") {
      const body = await readJson(req);
      const state = await loadState();
      const current = {
        keyLeakAlerts: true,
        keyLimitAlerts: true,
        ...(state.alerts ?? {}),
      };
      if (typeof body.keyLeakAlerts === "boolean")
        current.keyLeakAlerts = body.keyLeakAlerts;
      if (typeof body.keyLimitAlerts === "boolean")
        current.keyLimitAlerts = body.keyLimitAlerts;
      state.alerts = current;
      await saveState(state);
      json(res, 200, { settings: current });
      return;
    }

    if (pathname === "/evercode/api/keys" && method === "POST") {
      if (
        !enforceRate(
          res,
          `upload:${currentAccount()}`,
          UPLOAD_RATE_LIMIT,
          UPLOAD_RATE_WINDOW_MS,
        )
      ) {
        return;
      }
      const body = await readJson(req);
      const providerId = text(body.provider);
      const entry = PROVIDER_CATALOG.find((item) => item.id === providerId);
      if (!entry || entry.managed) throw new Error("Unknown provider.");
      // Cost guard: in free-only mode no paid provider key can be saved.
      if (FREE_ONLY && !entry.local) {
        throw new Error(
          "Free-only mode is on. Only local model servers (Ollama, LM Studio, llama.cpp) are allowed.",
        );
      }
      // A local server (Ollama, LM Studio, llama.cpp) needs no real key.
      const apiKey = text(body.apiKey) || (entry.local ? "local" : "");
      if (!apiKey) throw new Error("The key is empty.");
      if (apiKey.length > 500) throw new Error("That key is too long.");
      // eslint-disable-next-line no-control-regex -- control characters are not allowed in keys
      if (/[\u0000-\u001f]/.test(apiKey))
        throw new Error("The key has control characters in it.");

      const baseUrl = text(body.baseUrl) || entry.baseUrl;
      const model = text(body.model) || entry.model;
      // SSRF guard: the server never fetches an arbitrary private address.
      // Local provider entries may point at localhost; custom URLs may not.
      if (baseUrl) {
        assertAllowedUrl(baseUrl, { allowLocal: entry.local === true });
      }
      if (model.length > 200) throw new Error("That model name is too long.");
      const health = await probeProvider({
        id: entry.id,
        apiKey,
        baseUrl,
        model,
      });
      const labelForAlert = text(body.label) || entry.label;
      if (!health.ok && /\b(401|403|429)\b/.test(health.detail)) {
        await recordAlert({
          kind: "keyLimit",
          title: `API key alert: ${labelForAlert}`,
          detail: `The provider rejected the key or its limit is used up. Reason: ${health.detail.slice(0, 200)}`,
        });
      }
      // Leak check: is this key already sitting in plain text in a repo?
      const leakedAt = await scanRepoForKey(repoRoot(), apiKey);
      if (leakedAt) {
        await recordAlert({
          kind: "keyLeak",
          title: `API key leak warning: ${labelForAlert}`,
          detail: `This key is in plain text in ${leakedAt}. Rotate the key now and remove it from the code.`,
        });
      }

      const record = await storeProvider({
        provider: entry.id,
        label: text(body.label) || entry.label,
        // GitHub is a token, not a model provider: keep it out of routing.
        model: entry.id === "github" ? "" : model,
        baseUrl,
        apiKey,
      });
      await appendActivity({
        kind: "key",
        title: `${record.label} key saved`,
        detail: health.ok
          ? health.detail
          : `Saved, but the check failed: ${health.detail}`,
        status: health.ok ? "ok" : "failed",
      });
      // The first working key is the model for chats right away. A model that
      // somebody chose already stays.
      let applied = false;
      if (health.ok && record.model) {
        try {
          if (!(await appHasModel(backendUrl, sessionKey))) {
            await applyProvider(backendUrl, sessionKey, record);
            applied = true;
          }
        } catch (cause) {
          await appendActivity({
            kind: "route",
            title: `${record.label} is not the model for chats yet`,
            detail: cause.message,
            status: "failed",
          });
        }
      }
      json(res, 200, { provider: providerView(record), health, applied });
      return;
    }

    const keyMatch = /^\/evercode\/api\/keys\/([\w-]+)$/.exec(pathname);
    if (keyMatch && method === "DELETE") {
      const state = await loadState();
      const removed = state.providers.find((item) => item.id === keyMatch[1]);
      state.providers = state.providers.filter((item) => item !== removed);
      await saveState(state);
      if (removed) {
        await forgetProvider(backendUrl, sessionKey, removed).catch((cause) =>
          appendActivity({
            kind: "key",
            title: `${removed.label} key removed, but the app still has a copy`,
            detail: `Delete the model profile ${providerProfileName(removed)} in Settings > LLM. ${cause.message}`,
            status: "failed",
          }),
        );
      }
      json(res, 200, { removed: Boolean(removed) });
      return;
    }

    const testMatch = /^\/evercode\/api\/keys\/([\w-]+)\/test$/.exec(pathname);
    if (testMatch && method === "POST") {
      const state = await loadState();
      const provider = state.providers.find((item) => item.id === testMatch[1]);
      if (!provider) throw new Error("That key is gone.");
      probeCache.delete(probeCacheKey(provider));
      const health = await probeKey(provider);
      json(res, 200, { health });
      return;
    }

    if (pathname === "/evercode/api/local-model" && method === "GET") {
      json(res, 200, localModel.status());
      return;
    }

    if (pathname === "/evercode/api/local-model" && method === "POST") {
      localModel.install(async ({ apiKey, contextSize }) => {
        const { id, label, model, baseUrl } = PROVIDER_CATALOG.find(
          (item) => item.managed,
        );
        const fields = { provider: id, label, model, baseUrl, apiKey };
        const record = await storeProvider({ ...fields, contextSize });
        await applyProvider(backendUrl, sessionKey, record);
        await appendActivity({
          kind: "route",
          title: `Model selected: ${label}`,
          detail: model,
          status: "ok",
        });
      });
      json(res, 200, localModel.status());
      return;
    }

    if (pathname === "/evercode/api/route" && method === "POST") {
      const chosen = await pickHealthyProvider();
      if (!chosen.provider) {
        json(res, 200, {
          ok: false,
          attempts: chosen.attempts,
          error: "No stored provider key answered.",
        });
        return;
      }
      let applied = true;
      let applyError = null;
      try {
        await applyProvider(backendUrl, sessionKey, chosen.provider);
      } catch (cause) {
        applied = false;
        applyError = cause.message;
      }
      await appendActivity({
        kind: "route",
        title: `Model selected: ${chosen.provider.label}`,
        detail: `${chosen.provider.model} · ${chosen.provider.hint}${
          applied ? "" : ` · app default not changed: ${applyError}`
        }`,
        status: "ok",
      });
      json(res, 200, {
        ok: true,
        provider: providerView(chosen.provider),
        model: chosen.provider.model,
        applied,
        applyError,
        attempts: chosen.attempts,
      });
      return;
    }

    if (pathname === "/evercode/api/mcp/upload" && method === "POST") {
      if (
        !enforceRate(
          res,
          `upload:${currentAccount()}`,
          UPLOAD_RATE_LIMIT,
          UPLOAD_RATE_WINDOW_MS,
        )
      ) {
        return;
      }
      const body = await readJson(req);
      json(res, 200, await handleMcpUpload(body));
      return;
    }

    if (pathname === "/evercode/api/mcp/test" && method === "POST") {
      const body = await readJson(req);
      const key = text(body.key);
      if (!key) throw new Error("No connector key.");
      const result = await agent(backendUrl, sessionKey, "/api/mcp/test", {
        method: "POST",
        body: { name: key, server: body.server, timeout: 20 },
        timeoutMs: 30_000,
      });
      json(res, 200, result);
      return;
    }

    if (pathname === "/evercode/api/mcp/enabled" && method === "POST") {
      const body = await readJson(req);
      const key = text(body.key);
      if (!key) throw new Error("No connector key.");
      const state = await loadState();
      const physical = state.mcpServers?.[key]?.physical ?? key;
      await agent(
        backendUrl,
        sessionKey,
        `/api/settings/mcp/${encodeURIComponent(physical)}`,
        {
          method: "PATCH",
          body: { enabled: body.enabled !== false },
        },
      );
      json(res, 200, { ok: true, key, enabled: body.enabled !== false });
      return;
    }

    if (pathname === "/evercode/api/mcp/remove" && method === "POST") {
      const body = await readJson(req);
      const key = text(body.key);
      if (!key) throw new Error("No connector key.");
      // Only the owner record is removed. Another account keeps its own copy.
      const physical = await dropMcpRecord(key);
      await agent(
        backendUrl,
        sessionKey,
        `/api/settings/mcp/${encodeURIComponent(physical)}`,
        {
          method: "DELETE",
        },
      ).catch(() => undefined);
      json(res, 200, { ok: true });
      return;
    }

    if (pathname === "/evercode/api/skills" && method === "POST") {
      if (
        !enforceRate(
          res,
          `upload:${currentAccount()}`,
          UPLOAD_RATE_LIMIT,
          UPLOAD_RATE_WINDOW_MS,
        )
      ) {
        return;
      }
      const body = await readJson(req);
      json(res, 200, await handleSkillsUpload(body));
      return;
    }

    const skillDelete = /^\/evercode\/api\/skills\/([\w.-]+)$/.exec(pathname);
    if (skillDelete && method === "DELETE") {
      const state = await loadState();
      const skill = state.skills.find((item) => item.name === skillDelete[1]);
      if (skill) {
        const storageName = skill.storageName || skill.name;
        await rm(join(skillsRoot(), storageName), {
          recursive: true,
          force: true,
        });
        // Remove it from the folders the Agent Server reads, too.
        for (const dir of SKILL_LOAD_DIRS) {
          await rm(join(dir, storageName), {
            recursive: true,
            force: true,
          }).catch(() => undefined);
        }
        state.skills = state.skills.filter((item) => item.name !== skill.name);
        await saveState(state);
      }
      json(res, 200, { removed: Boolean(skill) });
      return;
    }

    const repoDirFor = (input) => {
      const root = repoRoot();
      const wanted = text(input);
      if (!wanted) throw new Error("Pick a repository or upload a zip first.");
      const dir = resolve(root, wanted);
      if (dir === root || !dir.startsWith(`${root}${sep}`)) {
        throw new Error("Only repositories in your own workspace can be used.");
      }
      if (!existsSync(dir)) {
        throw new Error("That repository does not exist on this server.");
      }
      // Resolve symlinks so a link inside the workspace cannot point at
      // another account's folder or system files.
      const realRoot = realpathSync(root);
      const realDir = realpathSync(dir);
      if (realDir === realRoot || !realDir.startsWith(`${realRoot}${sep}`)) {
        throw new Error("Only repositories in your own workspace can be used.");
      }
      return realDir;
    };

    // Check a zip file before any part of it is unpacked or kept.
    if (pathname === "/evercode/api/upload/inspect" && method === "POST") {
      if (
        !enforceRate(
          res,
          `upload:${currentAccount()}`,
          UPLOAD_RATE_LIMIT,
          UPLOAD_RATE_WINDOW_MS,
        )
      ) {
        return;
      }
      const raw = await readRawBody(req, MAX_ZIP_UPLOAD_BYTES);
      const report = inspectZipBuffer(raw);
      json(res, 200, {
        filename: text(url.searchParams.get("filename")),
        bytes: raw.length,
        ...report,
      });
      return;
    }

    // Upload a whole project as a zip. The safety check runs first.
    if (pathname === "/evercode/api/repos/upload" && method === "POST") {
      if (
        !enforceRate(
          res,
          `upload:${currentAccount()}`,
          UPLOAD_RATE_LIMIT,
          UPLOAD_RATE_WINDOW_MS,
        )
      ) {
        return;
      }
      const raw = await readRawBody(req, MAX_ZIP_UPLOAD_BYTES);
      const report = inspectZipBuffer(raw);
      if (!report.ok) {
        json(res, 400, {
          error: "The zip file failed the safety check.",
          report,
        });
        return;
      }
      const rawName = text(url.searchParams.get("name")) || "uploaded-repo";
      const name =
        rawName
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 64) || "uploaded-repo";
      const dest = join(repoRoot(), name);
      await rm(dest, { recursive: true, force: true });
      const extracted = await extractZipBuffer(raw, dest);
      await appendActivity({
        kind: "repo",
        title: `Uploaded zip: ${name}`,
        detail: `${extracted.files} files · ${extracted.bytes} bytes`,
        status: "done",
      });
      const scan = await scanRepoForRisks(dest);
      json(res, 200, {
        repo: name,
        path: safePath(dest),
        ...extracted,
        report,
        scan,
      });
      return;
    }

    // Send the current repository back as a zip, including applied fixes.
    if (pathname === "/evercode/api/repos/download" && method === "GET") {
      const dir = repoDirFor(url.searchParams.get("path"));
      const tmp = join(STATE_DIR, `download-${randomUUID()}.zip`);
      const zipped = await runZip(["-r", "-q", tmp, "."], dir);
      if (zipped.code !== 0) {
        throw new Error(
          `Could not build the zip: ${zipped.stderr.slice(0, 200) || "zip failed"}`,
        );
      }
      const data = await readFile(tmp);
      await rm(tmp, { force: true });
      const fileName = `${basename(dir).replace(/[^a-zA-Z0-9._-]/g, "_")}.zip`;
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${fileName}"`,
        "content-length": data.length,
        "cache-control": "no-store",
      });
      res.end(data);
      return;
    }

    if (pathname === "/evercode/api/security/scan" && method === "POST") {
      const body = await readJson(req);
      const dir = repoDirFor(body.path);
      const scan = await scanRepoForRisks(dir);
      json(res, 200, {
        repo: basename(dir),
        path: safePath(dir),
        ...scan,
      });
      return;
    }

    // Two ways to solve the findings: a plain agent prompt, or an MCP server
    // that the user drops in. Both start a real run on this repository.
    if (pathname === "/evercode/api/security/fix" && method === "POST") {
      if (
        !enforceRate(
          res,
          `ai:${currentAccount()}`,
          AI_RATE_LIMIT,
          AI_RATE_WINDOW_MS,
        )
      ) {
        return;
      }
      const body = await readJson(req);
      const dir = repoDirFor(body.path);
      const mode = text(body.mode) === "mcp" ? "mcp" : "prompt";
      if (mode === "mcp") {
        if (body.mcpServers && typeof body.mcpServers === "object") {
          const uploaded = await handleMcpUpload({
            mcpServers: body.mcpServers,
          });
          const failed = uploaded.installed.filter((item) => !item.ok);
          if (
            uploaded.installed.length > 0 &&
            failed.length === uploaded.installed.length
          ) {
            throw new Error(
              `The MCP connector did not install: ${failed.map((item) => item.error).join("; ")}`,
            );
          }
        }
        const state = await loadState();
        if (Object.keys(state.mcpServers ?? {}).length === 0) {
          throw new Error(
            "Drop in an MCP connector file first. Then run the fix again.",
          );
        }
      }
      const active = [...swarmRuns.values()].filter(
        (run) =>
          (run.accountId ?? ROOT_ACCOUNT) === currentAccount() &&
          run.status === "running",
      );
      if (active.length >= MAX_ACTIVE_SWARMS) {
        throw new Error(
          `You already have ${active.length} running swarm(s). Wait for one to finish first.`,
        );
      }
      const scan = await scanRepoForRisks(dir);
      const lines = scan.findings
        .slice(0, 40)
        .map(
          (item) =>
            `- [${item.severity}] ${item.file}${item.line ? `:${item.line}` : ""} ${item.message}`,
        );
      const goal = [
        `Fix the security findings in this repository (${scan.findings.length} found).`,
        lines.length > 0
          ? `Findings:\n${lines.join("\n")}`
          : "No rule matched. Review sign-in, input checks, secrets and dependencies.",
        mode === "mcp"
          ? "Use the installed MCP tools to scan deeper and apply the fixes."
          : "Find and fix the root cause of each issue, then run the project tests.",
        "Do not print, copy or commit secrets. Keep the changes small and working.",
      ].join("\n\n");
      const run = await startSwarm({
        backendUrl,
        sessionKey,
        goal,
        workers: 1,
        preset: "security",
        repo: null,
        branch: null,
        workingDir: dir,
      });
      json(res, 200, { mode, run, findings: scan.findings.length });
      return;
    }

    if (pathname === "/evercode/api/git/import" && method === "POST") {
      const body = await readJson(req);
      const result = await cloneRepo({
        repoInput: body.repo,
        branch: text(body.branch) || "main",
      });
      const head = await repoHead(result.path);
      // Git key check: look for committed secrets and warn. Never echo them.
      const findings = await scanRepoForSecrets(result.path);
      if (findings.length > 0) {
        await appendActivity({
          kind: "alert",
          alertKind: "repoSecret",
          title: `Git secret warning: ${body.repo}`,
          detail: `Found ${findings.length} file(s) that may hold keys: ${findings
            .slice(0, 5)
            .map((item) => `${item.file} (${item.kind})`)
            .join(
              ", ",
            )}. Rotate any real key and add these files to .gitignore.`,
          status: "warning",
        });
      }
      await appendActivity({
        kind: "git",
        title: `${result.cloned ? "Cloned" : "Updated"} ${body.repo}`,
        detail: `${head.files} files · ${head.commit?.slice(0, 8) ?? "no commits"} · ${safePath(result.path)}`,
        status: "done",
      });
      json(res, 200, {
        ...result,
        path: safePath(result.path),
        ...head,
        secretFindings: findings,
      });
      return;
    }

    if (pathname === "/evercode/api/git/push" && method === "POST") {
      const body = await readJson(req);
      const dir = resolve(text(body.path));
      // Boundary-check with the separator so a sibling such as
      // `repos-old` cannot be pushed through this route. Each account only
      // reaches its own repositories.
      const root = repoRoot();
      if (dir !== root && !dir.startsWith(`${root}${sep}`)) {
        throw new Error("Only imported repositories can be pushed.");
      }
      const message = text(body.message) || "smartoai.agents update";
      const add = await runGit(["add", "-A"], { cwd: dir });
      const commit = await runGit(["commit", "-m", message], { cwd: dir });
      const token = await githubToken();
      const push = await runGit(
        [
          ...(token ? ["-c", `credential.helper=${GIT_ENV_HELPER}`] : []),
          "push",
          "origin",
          text(body.branch) || "HEAD",
        ],
        { cwd: dir, token },
      );
      const head = await repoHead(dir);
      const payload = {
        add: add.code === 0,
        committed: commit.code === 0,
        committedMessage: commit.stdout.trim() || commit.stderr.trim(),
        pushed: push.code === 0,
        pushOutput: (push.stdout + push.stderr).trim().slice(-400),
        ...head,
      };
      await appendActivity({
        kind: "git",
        title: push.code === 0 ? "Pushed to GitHub" : "Push failed",
        detail: `${body.path} · ${head.commit?.slice(0, 8) ?? "no commit"} · ${payload.pushOutput || "no output"}`,
        status: push.code === 0 ? "ok" : "failed",
      });
      json(res, 200, payload);
      return;
    }

    if (pathname === "/evercode/api/swarm" && method === "POST") {
      if (
        !enforceRate(
          res,
          `ai:${currentAccount()}`,
          AI_RATE_LIMIT,
          AI_RATE_WINDOW_MS,
        )
      )
        return;
      const body = await readJson(req);
      const goal = text(body.goal);
      if (goal.length < 4) throw new Error("Write the goal first.");
      if (goal.length > 8000)
        throw new Error(
          "That goal is too long. Keep it under 8000 characters.",
        );
      // Cost guard: limit how many paid swarms run at the same time.
      const active = [...swarmRuns.values()].filter(
        (run) =>
          (run.accountId ?? ROOT_ACCOUNT) === currentAccount() &&
          run.status === "running",
      );
      if (active.length >= MAX_ACTIVE_SWARMS) {
        throw new Error(
          `You already have ${active.length} running swarm(s). Wait for one to finish.`,
        );
      }
      const run = await startSwarm({
        backendUrl,
        sessionKey,
        goal,
        workers: body.workers,
        preset: text(body.preset) || "all",
        repo: text(body.repo) || null,
        branch: text(body.branch) || null,
      });
      json(res, 200, { run });
      return;
    }

    const swarmMatch = /^\/evercode\/api\/swarm\/([\w-]+)$/.exec(pathname);
    if (swarmMatch && method === "GET") {
      const run = swarmRuns.get(swarmMatch[1]);
      if (!run || (run.accountId ?? ROOT_ACCOUNT) !== currentAccount()) {
        json(res, 404, { error: "That run is not in memory on this server." });
        return;
      }
      json(res, 200, { run });
      return;
    }

    if (pathname === "/evercode/api/swarm" && method === "GET") {
      json(res, 200, {
        runs: [...swarmRuns.values()]
          .filter((run) => (run.accountId ?? ROOT_ACCOUNT) === currentAccount())
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
      });
      return;
    }

    // Small and quick, because the sidebar and the home page ask often.
    if (pathname === "/evercode/api/loops" && method === "GET") {
      json(res, 200, {
        loops: loops.forAccount(currentAccount()).map(publicLoop),
      });
      return;
    }

    if (pathname === "/evercode/api/loops" && method === "POST") {
      if (
        !enforceRate(
          res,
          `ai:${currentAccount()}`,
          AI_RATE_LIMIT,
          AI_RATE_WINDOW_MS,
        )
      )
        return;
      const body = await readJson(req);
      const goal = text(body.goal);
      if (goal.length < 4) throw new Error("Write the standing goal first.");
      if (goal.length > 8000)
        throw new Error(
          "That goal is too long. Keep it under 8000 characters.",
        );
      const mine = loops
        .forAccount(currentAccount())
        .filter((item) => item.status === "active");
      if (mine.length >= MAX_ACTIVE_LOOPS) {
        throw new Error(
          `You can run ${MAX_ACTIVE_LOOPS} standing loops at once. Stop one first.`,
        );
      }
      const intervalMinutes = Math.max(
        LOOP_MIN_INTERVAL_MINUTES,
        Math.min(24 * 60, Number(body.intervalMinutes) || 30),
      );
      const workers = Math.max(
        1,
        Math.min(MAX_LOOP_WORKERS, Number(body.workers) || 1),
      );
      const preset =
        SWARM_PRESETS.find((item) => item.id === text(body.preset)) ??
        SWARM_PRESETS[0];
      const folder = text(body.folder) || null;
      if (
        folder &&
        !(
          isAbsolute(folder) &&
          statSync(folder, { throwIfNoEntry: false })?.isDirectory()
        )
      ) {
        throw new Error(`The folder ${folder} does not exist on this server.`);
      }
      const loop = loops.add(currentAccount(), {
        id: randomUUID(),
        goal,
        repo: text(body.repo) || null,
        branch: text(body.branch) || null,
        folder,
        intervalMinutes,
        workers,
        preset: preset.id,
        status: "active",
        startedAt: new Date().toISOString(),
        nextRunAt: new Date(
          Date.now() + (body.runNow ? 0 : intervalMinutes * 60_000),
        ).toISOString(),
      });
      await saveLoops(currentAccount());
      await appendActivity({
        kind: "loop",
        title:
          workers > 1
            ? `24/7 worker started (${workers} agents per run)`
            : "24/7 loop started",
        detail: `${goal.slice(0, 160)} · every ${intervalMinutes} min`,
        ref: loop.id,
        status: "active",
      });
      json(res, 200, { loop: publicLoop(loop) });
      return;
    }

    const loopRun = /^\/evercode\/api\/loops\/([\w-]+)\/run$/.exec(pathname);
    if (loopRun && method === "POST") {
      const loop = loops.get(loopRun[1]);
      if (!loop || loop.accountId !== currentAccount())
        throw new Error("That loop is not running.");
      if (!loops.runNow(loop)) {
        throw new Error(
          "This loop is working right now. The next run starts when this one ends.",
        );
      }
      json(res, 200, { ok: true, loop: publicLoop(loop) });
      return;
    }

    const loopDelete = /^\/evercode\/api\/loops\/([\w-]+)$/.exec(pathname);
    if (loopDelete && method === "DELETE") {
      const found = loops.get(loopDelete[1]);
      const loop = found && found.accountId === currentAccount() ? found : null;
      if (loop) await loops.remove(loop);
      await saveLoops(currentAccount());
      await appendActivity({
        kind: "loop",
        title: "24/7 loop stopped",
        detail: loop ? loop.goal.slice(0, 160) : loopDelete[1],
        status: "stopped",
      });
      json(res, 200, { stopped: Boolean(loop) });
      return;
    }

    if (pathname === "/evercode/api/activity" && method === "GET") {
      const state = await loadState();
      json(res, 200, { activity: state.activity.slice(0, ACTIVITY_LIMIT) });
      return;
    }

    if (pathname === "/evercode/api/activity" && method === "DELETE") {
      const state = await loadState();
      state.activity = [];
      await saveState(state);
      json(res, 200, { cleared: true });
      return;
    }

    if (pathname === "/evercode/api/agents/detect" && method === "GET") {
      const clis = [
        { id: "claude", label: "Claude Code", command: "claude" },
        { id: "codex", label: "Codex CLI", command: "codex" },
        { id: "gemini", label: "Gemini CLI", command: "gemini" },
        { id: "opencode", label: "OpenCode", command: "opencode" },
        { id: "qwen", label: "Qwen Code", command: "qwen" },
      ];
      const found = [];
      for (const cli of clis) {
        const check = await new Promise((resolvePromise) => {
          const child = spawn(
            "sh",
            [
              "-c",
              `command -v ${cli.command} && ${cli.command} --version 2>/dev/null | head -1`,
            ],
            {
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let out = "";
          child.stdout.on("data", (data) => {
            out += data.toString();
          });
          child.on("error", () => resolvePromise(null));
          child.on("close", (code) =>
            resolvePromise(code === 0 ? out.trim() : null),
          );
        });
        if (check) found.push({ ...cli, version: check.split("\n").pop() });
      }
      json(res, 200, { agents: found });
      return;
    }

    if (pathname === "/evercode/api/repos" && method === "GET") {
      const root = repoRoot();
      ensureDir(root);
      const entries = await readdir(root, { withFileTypes: true });
      const repos = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dir = join(root, entry.name);
        const info = await stat(dir).catch(() => null);
        repos.push({
          name: entry.name,
          path: dir,
          updatedAt: info?.mtime?.toISOString?.() ?? null,
          head: await repoHead(dir).catch(() => null),
        });
      }
      json(res, 200, { repos, root });
      return;
    }

    json(res, 404, { error: `No control-plane route for ${pathname}.` });
  }

  return async function handle(req, res, url) {
    const pathname = url.pathname;
    if (!pathname.startsWith("/evercode/api/")) return false;
    try {
      const method = req.method ?? "GET";
      // Ratings are shared by the whole app: public GET, signed POST.
      if (pathname === "/evercode/api/ratings") {
        await accountStore.run(ROOT_ACCOUNT, () =>
          handleRoute(pathname, req, res, url),
        );
        return true;
      }
      // Google and Apple send the browser here, so there is no session key. The
      // one-time state in the answer protects this route.
      const callback =
        /^\/evercode\/api\/accounts\/oauth\/(google|apple)\/callback$/.exec(
          pathname,
        );
      if (callback) {
        const params =
          method === "POST"
            ? new URLSearchParams(await readBody(req, 64 * 1024))
            : url.searchParams;
        const ticket = await signIn.callback(
          callback[1],
          Object.fromEntries(params),
        );
        res.writeHead(303, {
          location: `/login#sign-in=${ticket}`,
          "cache-control": "no-store",
        });
        res.end();
        return true;
      }
      // Sign-up and sign-in are limited hard per IP address.
      if (pathname.startsWith("/evercode/api/accounts/") && method === "POST") {
        if (
          ![
            "/logout",
            "/2fa/setup",
            "/2fa/enable",
            "/2fa/disable",
            "/delete",
          ].some((suffix) => pathname.endsWith(suffix)) &&
          !enforceRate(
            res,
            `auth:${clientIp(req)}`,
            AUTH_RATE_LIMIT,
            AUTH_RATE_WINDOW_MS,
          )
        ) {
          return true;
        }
      }
      if (!(await authorized(req))) {
        json(res, 401, {
          error: "Missing or wrong session key for this server.",
        });
        return true;
      }
      // Account routes run before an account exists (sign-up, sign-in, guest).
      if (pathname.startsWith("/evercode/api/accounts/")) {
        await accountStore.run(ROOT_ACCOUNT, () =>
          handleAccounts(pathname, req, res, method),
        );
        return true;
      }
      const account = await resolveAccount(req);
      if (!account) {
        json(res, 401, {
          error: "Sign in to your smartoai.agents account to continue.",
        });
        return true;
      }
      // General API limit per IP and per account. The ratings GET is public.
      if (
        !enforceRate(
          res,
          `api:${clientIp(req)}`,
          API_RATE_LIMIT,
          API_RATE_WINDOW_MS,
        ) ||
        !enforceRate(
          res,
          `acct:${account.id}`,
          API_RATE_LIMIT,
          API_RATE_WINDOW_MS,
        )
      ) {
        return true;
      }
      // Every other call runs inside this account's own context, so a key,
      // connector, skill, loop or swarm of one account is invisible to another.
      await accountStore.run(account.id, () =>
        handleRoute(pathname, req, res, url, account),
      );
    } catch (cause) {
      if (!res.headersSent) {
        json(res, Number(cause?.status) || 400, {
          error: cause?.message ?? "Request failed.",
        });
      }
    }
    return true;
  };
}
