/**
 * Keeps one long-running service alive for scripts/serve-preview-stack.mjs.
 *
 * The launcher in dev-with-automation.mjs gives up after three restarts so a
 * developer sees the problem. An unattended stack has nobody to restart it, so
 * this one never gives up: it waits longer between attempts instead. It also
 * replaces a service that is still running but no longer answers.
 */

import process from "node:process";
import { isProcessRunning, signalProcessTree } from "./dev-process-utils.mjs";

const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** End processes a dead service left in its group, such as uvx's child. */
function killLeftovers(proc) {
  if (!proc.pid || process.platform === "win32") return;
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {
    // Nothing is left.
  }
}

/** True when `url` answers with a success status in time. */
export async function answers(url, timeoutMs = 10_000) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {() => import("node:child_process").ChildProcess} options.start -
 *   Must spawn with `getProcessTreeSpawnOptions`.
 * @param {() => Promise<boolean>} options.isHealthy
 * @param {(message: string) => void} options.log
 * @param {number} [options.checkEveryMs]
 * @param {number} [options.failedChecksBeforeRestart] - Counted only after the
 *   service answered once: a first start can spend minutes on downloads.
 * @param {number} [options.minRestartDelayMs]
 * @param {number} [options.maxRestartDelayMs]
 * @param {number} [options.stableAfterMs] - A service that ran this long starts
 *   again with the shortest delay.
 */
export function superviseProcess({
  start,
  isHealthy,
  log,
  checkEveryMs = 15_000,
  failedChecksBeforeRestart = 4,
  minRestartDelayMs = 1000,
  maxRestartDelayMs = 60_000,
  stableAfterMs = 60_000,
}) {
  let proc = null;
  let stopping = false;
  let quickExits = 0;
  let restartTimer = null;

  function launch() {
    const current = start();
    const startedAt = Date.now();
    proc = current;
    let ended = false;

    const onEnd = (reason) => {
      if (ended) return;
      ended = true;
      killLeftovers(current);
      if (stopping) return;
      quickExits = Date.now() - startedAt >= stableAfterMs ? 0 : quickExits + 1;
      const delayMs = Math.min(
        maxRestartDelayMs,
        minRestartDelayMs * 2 ** Math.max(0, quickExits - 1),
      );
      log(`stopped (${reason}); starting again in ${delayMs / 1000}s`);
      restartTimer = setTimeout(launch, delayMs);
    };
    // A command that cannot be spawned emits "error" and never "exit".
    current.once("error", (error) => onEnd(error.message));
    current.once("exit", (code, signal) => onEnd(signal ?? `code ${code}`));

    void watchHealth(current, () => ended || stopping);
  }

  async function watchHealth(current, isOver) {
    let answered = false;
    let failedChecks = 0;
    while (!isOver()) {
      await wait(checkEveryMs);
      if (isOver()) return;
      if (await isHealthy()) {
        answered = true;
        failedChecks = 0;
      } else if (answered) {
        failedChecks += 1;
        if (failedChecks >= failedChecksBeforeRestart && !isOver()) {
          log("does not answer any more; stopping it");
          signalProcessTree(current, "SIGKILL");
          return;
        }
      }
    }
  }

  launch();

  return {
    async stop(graceMs = 3000) {
      stopping = true;
      clearTimeout(restartTimer);
      if (!isProcessRunning(proc)) return;
      signalProcessTree(proc, "SIGTERM");
      const deadline = Date.now() + graceMs;
      while (isProcessRunning(proc) && Date.now() < deadline) await wait(50);
      signalProcessTree(proc, "SIGKILL");
      killLeftovers(proc);
    },
  };
}
