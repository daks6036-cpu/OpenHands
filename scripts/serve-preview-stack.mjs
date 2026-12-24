/**
 * Unattended stack: Agent Server + automation service + production frontend.
 *
 * Starts the released `openhands-agent-server` and `openhands-automation` (via
 * uvx, with the same commands the other launchers build) on 127.0.0.1, then
 * serves the production build through scripts/serve-static-preview.mjs and
 * proxies the API to them. scripts/serve-static-preview.mjs also hosts the
 * control plane, which runs the 24/7 loops and swarms.
 *
 * Every service is supervised: one that exits, or stops answering, is started
 * again on its own while the others keep running.
 *
 * The page hands its API key to every visitor, and the agent runs commands
 * without asking. Who can open the port can therefore run commands on this
 * machine. Use `--host 127.0.0.1`, or put a sign-in in front of it.
 *
 * Requirements: `npm run build`, and a model: an LLM key entered in the app, or
 * the free model of scripts/evercode-local-model.mjs, which this script runs
 * once someone installed it in the app.
 *
 * Usage: npm run serve:real [-- --port 3000] [--host 0.0.0.0]
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { isLoopbackBind } from "./bind-host.mjs";
import {
  getProcessTreeSpawnOptions,
  resolveWindowsCommand,
} from "./dev-process-utils.mjs";
import {
  buildAgentServerLaunch,
  buildAutomationLaunch,
  buildAutomationRuntimeServicesInfo,
  buildConfig,
  buildRouteArgs,
  checkPrerequisites,
  ensureDirectories,
  getAgentServerBaseUrl,
  getLocalServiceRoutes,
  parseAgentServerLogLine,
  resolveAutomationKvSecret,
  seedAutomationSecret,
} from "./dev-with-automation.mjs";
import {
  localModelDir,
  readLocalModelLaunch,
} from "./evercode-local-model.mjs";
import { answers, superviseProcess } from "./service-supervisor.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = join(projectRoot, "build");
const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};

const services = [];
let shuttingDown = false;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[stack] shutting down...");
  await Promise.all(services.map((service) => service.stop()));
  process.exit(code);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => void shutdown(0));
}

function log(name, message) {
  console.log(`[${name}] ${message}`);
}

/** Start a service and keep it running until the stack stops. */
function run(name, launch, healthUrl, parseLogLine = () => null) {
  log(name, `starting (${launch.source ?? launch.command})`);
  const supervisor = superviseProcess({
    start: () => {
      const child = spawn(
        resolveWindowsCommand(launch.command),
        launch.args,
        getProcessTreeSpawnOptions({
          cwd: launch.cwd,
          env: { ...process.env, ...launch.env },
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (data) => {
          for (const line of data.toString().split("\n")) {
            const trimmed = line.trim();
            if (trimmed) log(name, parseLogLine(trimmed)?.text ?? trimmed);
          }
        });
      }
      return child;
    },
    isHealthy: () => answers(healthUrl),
    log: (message) => log(name, message),
  });
  services.push(supervisor);
  return supervisor;
}

/** Run the free model while its launch file is there. The app writes it. */
async function followLocalModel() {
  const dir = localModelDir();
  let current = null;
  while (!shuttingDown) {
    const launch = readLocalModelLaunch(dir);
    const id = launch && JSON.stringify(launch);
    if (id !== (current?.id ?? null)) {
      if (current) {
        services.splice(services.indexOf(current.supervisor), 1);
        await current.supervisor.stop();
      }
      current = launch && {
        id,
        supervisor: run("free-model", launch, launch.healthUrl),
      };
    }
    await new Promise((r) => {
      setTimeout(r, 1000);
    });
  }
}

/** Wait as long as it takes. The supervisor keeps restarting a failed start. */
async function waitUntilReady(name, url) {
  const startedAt = Date.now();
  let reportedMinutes = 0;
  while (!shuttingDown && !(await answers(url, 5000))) {
    const minutes = Math.floor((Date.now() - startedAt) / 60_000);
    if (minutes > reportedMinutes) {
      reportedMinutes = minutes;
      log(name, `still not ready after ${minutes} min; see the log above`);
    }
    await new Promise((r) => {
      setTimeout(r, 1000);
    });
  }
  if (!shuttingDown) log(name, "ready");
}

async function main() {
  console.log("[stack] Agent Canvas, unattended");
  if (!existsSync(join(buildDir, "index.html"))) {
    throw new Error("There is no build/index.html. Run `npm run build` first.");
  }

  // uvx installs into ~/.local/bin, which a non-login shell may not have on PATH.
  process.env.PATH = [
    join(homedir(), ".local", "bin"),
    process.env.PATH ?? "",
  ].join(delimiter);
  checkPrerequisites({ checkNpm: false, checkFrontendDependencies: false });

  const config = await buildConfig({
    port: Number.parseInt(argValue("port", process.env.PORT || "3000"), 10),
    host: argValue("host", process.env.OH_BIND_HOST || "0.0.0.0"),
    // Only the two backend services come from this config; the frontend is
    // scripts/serve-static-preview.mjs below, which hands out the key.
    backendOnly: true,
    allowLanSessionKey: true,
  });
  config.mode = "agent-canvas";
  // The editor route needs --vscode-base-path support in the preview server.
  config.vscodeBasePath = undefined;
  ensureDirectories(config);
  config.automationKvSecret = resolveAutomationKvSecret(config);

  const agentServerUrl = getAgentServerBaseUrl(config);
  run(
    "agent-server",
    buildAgentServerLaunch(config),
    `${agentServerUrl}/alive`,
    parseAgentServerLogLine,
  );
  await waitUntilReady("agent-server", `${agentServerUrl}/server_info`);
  if (shuttingDown) return;

  // Agents read this secret to create automations.
  await seedAutomationSecret(config);
  run(
    "automation",
    buildAutomationLaunch(config),
    `http://127.0.0.1:${config.autoBackendPort}/api/automation/health`,
  );

  void followLocalModel();

  const previewUrl = `http://127.0.0.1:${config.ingressPort}/`;
  run(
    "preview",
    {
      command: process.execPath,
      args: [
        join(projectRoot, "scripts", "serve-static-preview.mjs"),
        "--dir",
        buildDir,
        "--port",
        String(config.ingressPort),
        "--host",
        config.bindHost,
        "--runtime-services-info",
        JSON.stringify(buildAutomationRuntimeServicesInfo(config)),
        ...buildRouteArgs(getLocalServiceRoutes(config)),
      ],
      cwd: projectRoot,
      // Not an argument: every user of the machine can read arguments in `ps`.
      env: {
        SESSION_API_KEY: config.sessionApiKey,
        EVERCODE_RUNS_LOCAL_MODEL: "1",
      },
    },
    previewUrl,
  );
  await waitUntilReady("preview", previewUrl);
  if (shuttingDown) return;
  console.log(`[stack] open http://localhost:${config.ingressPort}/`);
  if (!isLoopbackBind(config.bindHost)) {
    console.log(
      `[stack] WARNING: listening on ${config.bindHost}. Anyone who can open this port gets the API key and can run commands on this machine. Use --host 127.0.0.1 or put a sign-in in front of it.`,
    );
  }
}

main().catch((error) => {
  console.error(`[stack] failed: ${error.message}`);
  void shutdown(1);
});
