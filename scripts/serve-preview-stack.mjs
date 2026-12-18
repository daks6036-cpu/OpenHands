/**
 * Preview stack: real Agent Server + compressed static frontend.
 *
 * Starts the released `openhands-agent-server` (via uvx, the same command the
 * dev launchers build) on 127.0.0.1:18000, then serves the production build
 * through scripts/serve-static-preview.mjs on 0.0.0.0:3000 and proxies the
 * API, sockets and server-info paths to it. The frontend keeps the Brotli/Gzip
 * and immutable-cache behaviour of the preview server while conversations run
 * on the real backend.
 *
 * Requirements: an LLM key, entered in the app (Settings / onboarding) or in
 * .env. The agent-server starts without one; conversations then fail at the
 * first model call.
 *
 * Usage: npm run serve:real [-- --port 3000]
 */

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  buildAgentServerCommand,
  buildAgentServerEnv,
  buildSafeDevConfig,
} from "./dev-safe.mjs";
import { signalProcessTree } from "./dev-process-utils.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};

const previewPort = Number.parseInt(
  argValue("port", process.env.PORT || "3000"),
  10,
);
const agentServerPort = Number.parseInt(
  process.env.OH_CANVAS_SAFE_BACKEND_PORT || "18000",
  10,
);

// uvx installs into ~/.local/bin, which a non-login shell may not have on PATH.
const pathWithUv = `${join(homedir(), ".local", "bin")}:${process.env.PATH ?? ""}`;
const env = { ...process.env, PATH: pathWithUv };

const config = buildSafeDevConfig(projectRoot, {
  ...env,
  OH_CANVAS_SAFE_BACKEND_PORT: String(agentServerPort),
  OH_CANVAS_SAFE_VSCODE_PORT: String(agentServerPort + 1),
});

for (const dir of [
  config.stateDir,
  config.conversationsPath,
  config.workspacesPath,
  config.bashEventsDir,
  config.tmuxTmpDir,
]) {
  mkdirSync(dir, { recursive: true });
}

const backendUrl = `http://127.0.0.1:${agentServerPort}`;
const children = [];
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[stack] shutting down...");
  for (const child of children) signalProcessTree(child, "SIGTERM");
  setTimeout(() => {
    for (const child of children) signalProcessTree(child, "SIGKILL");
    process.exit(code);
  }, 3000);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function log(prefix, message) {
  console.log(`[${prefix}] ${message}`);
}

function run(name, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd ?? projectRoot,
    env: { ...env, ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const pipe = (stream, tag) =>
    stream.on("data", (data) => {
      data
        .toString()
        .split("\n")
        .filter((line) => line.trim())
        .forEach((line) => log(name, `${tag}${line.trim()}`));
    });
  pipe(child.stdout, "");
  pipe(child.stderr, "");
  child.on("error", (error) => log(name, `failed to start: ${error.message}`));
  child.on("exit", (code) => {
    if (!shuttingDown) {
      log(name, `exited with code ${code}`);
      shutdown(code === 0 ? 1 : (code ?? 1));
    }
  });
  children.push(child);
  return child;
}

async function waitFor(url, timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // keep trying
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function main() {
  console.log("[stack] Agent Canvas preview stack");
  log("agent-server", `starting on ${backendUrl} (state in ${config.stateDir})`);

  const command = buildAgentServerCommand(env);
  log("agent-server", `using ${command.source}`);
  run(
    "agent-server",
    command.command,
    [
      ...command.args,
      "--host",
      "127.0.0.1",
      "--port",
      String(agentServerPort),
    ],
    {
      cwd: config.workspacesPath,
      env: buildAgentServerEnv(config, { env }),
    },
  );

  const ready = await waitFor(`${backendUrl}/server_info`);
  if (!ready) {
    log("agent-server", "did not become ready; see the log above");
    shutdown(1);
    return;
  }
  log("agent-server", "ready");

  run(
    "preview",
    process.execPath,
    [
      join(projectRoot, "scripts", "serve-static-preview.mjs"),
      "--dir",
      join(projectRoot, "build"),
      "--port",
      String(previewPort),
      "--host",
      "0.0.0.0",
      "--session-api-key",
      config.sessionApiKey,
      ...["/api", "/sockets", "/server_info", "/alive", "/health", "/ready", "/openapi.json", "/docs"].flatMap(
        (prefix) => ["--route", `${prefix}=${backendUrl}`],
      ),
    ],
    { env: { SESSION_API_KEY: config.sessionApiKey } },
  );
  log("preview", `open http://localhost:${previewPort}/`);
}

main().catch((error) => {
  console.error(`[stack] failed: ${error.message}`);
  shutdown(1);
});
