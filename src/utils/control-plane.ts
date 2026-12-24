/**
 * Client for the smartoai.agents control plane (scripts/evercode-control-plane.mjs).
 *
 * The control plane runs on the same server as the app, so every call is
 * same-origin and carries the launcher session key. Nothing here is mock:
 * each function reaches the server, and the server reaches a provider, the
 * Agent Server, git, or the disk.
 */

import { getAccountToken } from "#/utils/local-vault";

function sessionKey(): string {
  const injected = (
    window as unknown as { __AGENT_CANVAS_SESSION_API_KEY__?: string }
  ).__AGENT_CANVAS_SESSION_API_KEY__;
  if (typeof injected === "string" && injected) return injected;
  try {
    const stored = JSON.parse(
      window.localStorage.getItem("openhands-agent-server-config") ?? "{}",
    ) as { sessionApiKey?: string };
    return stored.sessionApiKey ?? "";
  } catch {
    return "";
  }
}

async function call<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`/evercode/api${path}`, {
    method: options.method ?? "GET",
    headers: {
      "content-type": "application/json",
      "x-session-api-key": sessionKey(),
      "x-evercode-account-token": getAccountToken(),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const raw = await response.text();
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message =
      (body as { error?: string } | null)?.error ??
      (typeof body === "object" && body && "detail" in body
        ? String((body as { detail: unknown }).detail)
        : null) ??
      `The control plane answered ${response.status}.`;
    throw new Error(message);
  }
  return body as T;
}

export interface ProviderHealth {
  ok: boolean;
  detail: string;
}

export interface StoredProvider {
  id: string;
  provider: string;
  label: string;
  model: string;
  baseUrl: string;
  hint: string;
  createdAt: string;
  health: ProviderHealth;
}

export interface ProviderCatalogEntry {
  id: string;
  label: string;
  model: string;
  baseUrl: string;
  probe: string;
  /** True for a model server on localhost that needs no real key. */
  local?: boolean;
}

export interface SwarmWorker {
  index: number;
  role: string;
  /** Stable id of the subagent role, for example `security`. */
  agent?: string;
  /** Short name of the subagent role, for example `Security`. */
  title?: string;
  status: string;
  conversationId: string | null;
  answer: string | null;
  error: string | null;
}

export interface SwarmRun {
  id: string;
  goal: string;
  repo: string | null;
  branch: string | null;
  preset?: string;
  presetLabel?: string;
  model: string;
  provider: string;
  startedAt: string;
  finishedAt?: string;
  status: string;
  workers: SwarmWorker[];
  combined: string | null;
  workersStarted?: number;
}

export interface StandingLoop {
  id: string;
  goal: string;
  repo: string | null;
  branch: string | null;
  /** A folder on the server the loop works in, instead of a repository. */
  folder?: string | null;
  intervalMinutes: number;
  status: string;
  /** A run is in progress. The next one starts after it ends. */
  running?: boolean;
  runs: number;
  lastRunAt: string | null;
  lastConversationId: string | null;
  lastError: string | null;
  /** Final answer of the last good run. The next run continues from it. */
  lastReport?: string | null;
  nextRunAt: string | null;
  startedAt: string;
  /** Agents deployed on each tick. More than one is a scheduled swarm. */
  workers?: number;
  /** Team plan the agents follow, for example `ship` or `secure`. */
  preset?: string;
}

export interface SubagentRole {
  id: string;
  title: string;
  focus: string;
}

export interface SwarmPreset {
  id: string;
  label: string;
  description: string;
  size: number;
}

export interface LocalProvider {
  id: string;
  label: string;
  model: string;
  baseUrl: string;
}

export interface ActivityEntry {
  id: string;
  at: string;
  kind: string;
  title: string;
  detail: string;
  status: string;
}

export interface SkillRecord {
  name: string;
  filename: string;
  path: string;
  /** Folders the Agent Server reads, where this skill now sits. */
  installedDirs?: string[];
  /** True when the Agent Server listed the skill after install. */
  agentSeesSkill?: boolean | null;
  bytes: number;
  createdAt: string;
  preview: string;
}

export interface RatingComment {
  name: string;
  stars: number;
  comment: string;
  createdAt: string;
}

export interface RatingSummary {
  count: number;
  average: number;
  total: number;
  /** Counts for 1, 2, 3, 4 and 5 stars. */
  distribution: number[];
  comments: RatingComment[];
  yours?: number;
}

export interface AiAgentConnector {
  id: string;
  key: string;
  label: string;
  /** Command that must exist on the server for this connector to work. */
  binary: string;
  description: string;
  /** Real MCP server config, installed through the same path as an upload. */
  server: Record<string, unknown>;
}

export interface AccountInfo {
  id: string;
  email: string;
  name: string;
  provider: string;
  createdAt?: string;
  totpEnabled?: boolean;
}

export interface ControlPlaneState {
  /** The signed-in account these settings belong to. */
  account: AccountInfo | null;
  providers: StoredProvider[];
  providerCatalog: ProviderCatalogEntry[];
  skills: SkillRecord[];
  /** Keys of the connectors this server saved and re-installs on start. */
  connectors: string[];
  ratings: RatingSummary;
  aiAgentConnectors: AiAgentConnector[];
  /** Every subagent role a swarm can use. */
  subagents?: SubagentRole[];
  /** Named team plans for a swarm or a loop. */
  swarmPresets?: SwarmPreset[];
  /** Model servers on localhost that need no API key. */
  localProviders?: LocalProvider[];
  limits: { maxSwarmWorkers: number; maxLoopWorkers?: number };
  activity: ActivityEntry[];
  loops: StandingLoop[];
  swarms: SwarmRun[];
  agent: { online: boolean; llmKeySet: boolean };
  paths: {
    state: string;
    repos: string;
    skills: string;
    skillLoadDirs: string[];
  };
}

export const getControlPlaneState = () => call<ControlPlaneState>("/state");

export const addProviderKey = (input: {
  provider: string;
  apiKey: string;
  label?: string;
  model?: string;
  baseUrl?: string;
}) =>
  call<{
    provider: StoredProvider;
    health: ProviderHealth;
    /** The key is now the model for chats, because there was none before. */
    applied: boolean;
  }>("/keys", { method: "POST", body: input });

/** The free model that runs on this server and needs no API key. */
export interface FreeModelStatus {
  available: boolean;
  /** Why it is not available, in plain words. */
  reason: string | null;
  state: "off" | "downloading" | "starting" | "ready" | "failed";
  error: string | null;
  /** 0 when the server has its own files and downloads nothing. */
  totalBytes: number;
  receivedBytes: number;
}

export const getFreeModel = () => call<FreeModelStatus | null>("/local-model");

/** Install it in the background and make it the model for chats. */
export const installFreeModel = () =>
  call<FreeModelStatus>("/local-model", { method: "POST" });

export const deleteProviderKey = (id: string) =>
  call<{ removed: boolean }>(`/keys/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

export const testProviderKey = (id: string) =>
  call<{ health: ProviderHealth }>(`/keys/${encodeURIComponent(id)}/test`, {
    method: "POST",
  });

export const routeModels = () =>
  call<{
    ok: boolean;
    model?: string;
    provider?: StoredProvider;
    applied?: boolean;
    applyError?: string | null;
    attempts: { id: string; label: string; ok: boolean; detail: string }[];
    error?: string;
  }>("/route", { method: "POST" });

export const uploadMcpFile = (mcpServers: Record<string, unknown>) =>
  call<{
    installed: {
      key: string;
      ok: boolean;
      /** The handshake at install time answered. */
      working?: boolean;
      tools?: string[];
      error?: string | null;
    }[];
  }>("/mcp/upload", { method: "POST", body: { mcpServers } });

/** Install one MCP server (stdio, sse or http) through the real upload path. */
export const addMcpServer = (name: string, server: Record<string, unknown>) =>
  uploadMcpFile({ [name]: server });

export const getRatings = () => call<RatingSummary>("/ratings");

/** A stable browser id, so one browser has one rating it can change. */
export function getClientId(): string {
  const key = "evercode.client.v1";
  try {
    const existing = window.localStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const id =
      typeof window.crypto?.randomUUID === "function"
        ? window.crypto.randomUUID()
        : `c-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(key, id);
    return id;
  } catch {
    return `c-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export const submitRating = (input: {
  stars: number;
  comment?: string;
  name?: string;
  client?: string;
}) =>
  call<RatingSummary>("/ratings", {
    method: "POST",
    body: { ...input, client: input.client ?? getClientId() },
  });

export const testMcpServer = (key: string, server: Record<string, unknown>) =>
  call<{ ok?: boolean; tools?: string[]; error?: string }>("/mcp/test", {
    method: "POST",
    body: { key, server },
  });

export const setMcpEnabled = (key: string, enabled: boolean) =>
  call<{ ok: boolean }>("/mcp/enabled", {
    method: "POST",
    body: { key, enabled },
  });

export const removeMcpServer = (key: string) =>
  call<{ ok: boolean }>("/mcp/remove", { method: "POST", body: { key } });

export const uploadSkill = (input: {
  name: string;
  filename: string;
  content: string;
  description?: string;
}) =>
  call<{
    skill: SkillRecord;
    installed: { dir: string; ok: boolean; error?: string }[];
  }>("/skills", { method: "POST", body: input });

export const deleteSkill = (name: string) =>
  call<{ removed: boolean }>(`/skills/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });

export interface RepoImportResult {
  path: string;
  cloned: boolean;
  source: string;
  branch: string;
  tokenUsed: boolean;
  commit: string | null;
  author: string | null;
  subject: string | null;
  files: number;
}

export const importRepo = (input: {
  repo: string;
  branch?: string;
  goal?: string;
}) => call<RepoImportResult>("/git/import", { method: "POST", body: input });

export const pushRepo = (input: {
  path: string;
  message: string;
  branch?: string;
}) =>
  call<{
    add: boolean;
    committed: boolean;
    committedMessage: string;
    pushed: boolean;
    pushOutput: string;
    commit: string | null;
    files: number;
  }>("/git/push", { method: "POST", body: input });

export interface ZipFinding {
  level: "block" | "warn";
  entry?: string;
  message: string;
}

export interface ZipReport {
  ok: boolean;
  entries: number;
  totalBytes: number;
  findings: ZipFinding[];
}

export interface SecurityFinding {
  file: string;
  line: number;
  rule: string;
  severity: "high" | "medium" | "low";
  message: string;
}

export interface SecurityScanResult {
  repo: string;
  path: string;
  filesScanned: number;
  findings: SecurityFinding[];
  summary: { high: number; medium: number; low: number };
}

function controlHeaders(extra: Record<string, string> = {}) {
  return {
    "x-session-api-key": sessionKey(),
    "x-evercode-account-token": getAccountToken(),
    ...extra,
  };
}

async function controlFetch(path: string, init: RequestInit = {}) {
  return await fetch(`/evercode/api${path}`, {
    ...init,
    headers: controlHeaders((init.headers ?? {}) as Record<string, string>),
  });
}

/** Upload a whole project zip. The server checks it before it is unpacked. */
export async function uploadRepoZip(
  name: string,
  file: Blob,
): Promise<{
  repo: string;
  path: string;
  files: number;
  bytes: number;
  report: ZipReport;
  scan: SecurityScanResult;
}> {
  const response = await controlFetch(
    `/repos/upload?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { "content-type": "application/zip" },
      body: file,
    },
  );
  const raw = await response.text();
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message = (body as { error?: string } | null)?.error;
    throw new Error(message ?? `The upload failed (${response.status}).`);
  }
  return body as {
    repo: string;
    path: string;
    files: number;
    bytes: number;
    report: ZipReport;
    scan: SecurityScanResult;
  };
}

/** Download the current repository folder, with fixes, as a zip file. */
export async function downloadRepoZip(path: string): Promise<Blob> {
  const response = await controlFetch(
    `/repos/download?path=${encodeURIComponent(path)}`,
  );
  if (!response.ok) {
    const raw = await response.text();
    let message = `The download failed (${response.status}).`;
    try {
      message = (JSON.parse(raw) as { error?: string }).error ?? message;
    } catch {
      // Keep the generic message.
    }
    throw new Error(message);
  }
  return await response.blob();
}

export const scanRepo = (path: string) =>
  call<SecurityScanResult>("/security/scan", {
    method: "POST",
    body: { path },
  });

export const fixSecurity = (input: {
  path: string;
  mode: "prompt" | "mcp";
  mcpServers?: Record<string, unknown>;
}) =>
  call<{ mode: string; run: SwarmRun; findings: number }>("/security/fix", {
    method: "POST",
    body: input,
  });

export const detectAgentClis = () =>
  call<{
    agents: { id: string; label: string; command: string; version: string }[];
  }>("/agents/detect");

export const listRepos = () =>
  call<{
    repos: {
      name: string;
      path: string;
      updatedAt: string | null;
      head: { commit: string | null; files: number } | null;
    }[];
    root: string;
  }>("/repos");

export const startSwarm = (input: {
  goal: string;
  workers: number;
  preset?: string;
  repo?: string;
  branch?: string;
}) => call<{ run: SwarmRun }>("/swarm", { method: "POST", body: input });

export const getSwarm = (id: string) =>
  call<{ run: SwarmRun }>(`/swarm/${encodeURIComponent(id)}`);

export const listSwarms = () => call<{ runs: SwarmRun[] }>("/swarm");

export const registerAccount = (input: {
  email: string;
  name?: string;
  passphrase: string;
  provider?: string;
  ageConfirmed: boolean;
  turnstileToken?: string;
}) =>
  call<{ account: AccountInfo; token: string }>("/accounts/register", {
    method: "POST",
    body: input,
  });

export const loginAccount = (input: {
  email: string;
  passphrase: string;
  totp?: string;
  turnstileToken?: string;
}) =>
  call<{ account: AccountInfo; token: string }>("/accounts/login", {
    method: "POST",
    body: input,
  });

export const logoutAccount = () =>
  call<{ ok: boolean }>("/accounts/logout", { method: "POST" });

export const deleteAccount = (input: { passphrase?: string; totp?: string }) =>
  call<{ deleted: boolean }>("/accounts/delete", {
    method: "POST",
    body: input,
  });

export const setupTwoFactor = () =>
  call<{ secret: string; otpauthUrl: string }>("/accounts/2fa/setup", {
    method: "POST",
  });

export const enableTwoFactor = (code: string) =>
  call<{ account: AccountInfo }>("/accounts/2fa/enable", {
    method: "POST",
    body: { code },
  });

export const disableTwoFactor = (code: string) =>
  call<{ account: AccountInfo }>("/accounts/2fa/disable", {
    method: "POST",
    body: { code },
  });

export interface AlertSettings {
  keyLeakAlerts: boolean;
  keyLimitAlerts: boolean;
}

export const getAlerts = () =>
  call<{ settings: AlertSettings; alerts: ActivityEntry[] }>("/alerts");

export const setAlerts = (input: Partial<AlertSettings>) =>
  call<{ settings: AlertSettings }>("/alerts", { method: "POST", body: input });

export const guestAccount = (turnstileToken?: string) =>
  call<{ account: AccountInfo; token: string }>("/accounts/guest", {
    method: "POST",
    body: turnstileToken ? { turnstileToken } : undefined,
  });

export interface SignInAvailability {
  google: boolean;
  apple: boolean;
}

/** Which of Google and Apple are set up on this server. */
export const getSignInAvailability = () =>
  call<SignInAvailability>("/accounts/oauth");

export const startOAuth = (provider: keyof SignInAvailability) =>
  call<{ url: string; browserKey: string }>("/accounts/oauth/start", {
    method: "POST",
    body: { provider },
  });

/** Either the session, or the one value that is still missing for it. */
export type OAuthResult =
  | { account: AccountInfo; token: string }
  | { needs: "passphrase" | "totp"; message: string };

export const finishOAuth = (input: {
  ticket: string;
  browserKey: string;
  passphrase?: string;
  totp?: string;
}) =>
  call<OAuthResult>("/accounts/oauth/finish", { method: "POST", body: input });

export const getAccountMe = () =>
  call<{ account: AccountInfo }>("/accounts/me");

export const listLoops = () => call<{ loops: StandingLoop[] }>("/loops");

export const startLoop = (input: {
  goal: string;
  intervalMinutes: number;
  repo?: string;
  branch?: string;
  folder?: string;
  runNow?: boolean;
  workers?: number;
  preset?: string;
}) => call<{ loop: StandingLoop }>("/loops", { method: "POST", body: input });

export const runLoopNow = (id: string) =>
  call<{ ok: boolean }>(`/loops/${encodeURIComponent(id)}/run`, {
    method: "POST",
  });

export const stopLoop = (id: string) =>
  call<{ stopped: boolean }>(`/loops/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

export const getActivity = () =>
  call<{ activity: ActivityEntry[] }>("/activity");

export const clearActivity = () =>
  call<{ cleared: boolean }>("/activity", { method: "DELETE" });
