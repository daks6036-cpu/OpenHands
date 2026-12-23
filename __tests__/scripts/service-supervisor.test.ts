// @vitest-environment node
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getProcessTreeSpawnOptions } from "../../scripts/dev-process-utils.mjs";
import { superviseProcess } from "../../scripts/service-supervisor.mjs";

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(process.platform === "win32")("superviseProcess", () => {
  let dir = "";
  let stop: () => Promise<void> = async () => {};
  const messages: string[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "supervisor-"));
    messages.length = 0;
  });
  afterEach(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Each start writes one PID line, then runs `script`. */
  function supervise(
    script: string,
    options: Partial<Parameters<typeof superviseProcess>[0]> = {},
  ) {
    const pidFile = join(dir, "pids");
    const supervisor = superviseProcess({
      start: () =>
        spawn(
          "sh",
          ["-c", `echo $$ >> "${pidFile}"; ${script}`],
          getProcessTreeSpawnOptions({ stdio: "ignore" }),
        ),
      isHealthy: async () => true,
      log: (message) => messages.push(message),
      checkEveryMs: 20,
      minRestartDelayMs: 5,
      maxRestartDelayMs: 20,
      ...options,
    });
    stop = () => supervisor.stop();
    return () => {
      try {
        return readFileSync(pidFile, "utf8").trim().split("\n").map(Number);
      } catch {
        return [];
      }
    };
  }

  it("keeps starting a service that keeps exiting", async () => {
    const pids = supervise("exit 1");
    await vi.waitFor(() => expect(pids().length).toBeGreaterThan(6), 5000);
  });

  it("waits longer between quick exits, up to the maximum", async () => {
    supervise("exit 1", { minRestartDelayMs: 10, maxRestartDelayMs: 40 });
    await vi.waitFor(() => expect(messages.length).toBeGreaterThan(3), 5000);
    expect(messages.slice(0, 4).map((line) => line.split(" in ")[1])).toEqual([
      "0.01s",
      "0.02s",
      "0.04s",
      "0.04s",
    ]);
  });

  it("restarts a service that is killed, and its orphaned children", async () => {
    const childFile = join(dir, "children");
    const pids = supervise(`sleep 60 & echo $! >> "${childFile}"; wait`);
    const children = () =>
      readFileSync(childFile, "utf8").trim().split("\n").map(Number);
    await vi.waitFor(() => expect(children()).toHaveLength(1), 5000);
    const [firstChild] = children();

    process.kill(pids()[0], "SIGKILL");
    await vi.waitFor(() => expect(children()).toHaveLength(2), 5000);
    // The old child would still hold the port of the new service.
    await vi.waitFor(() => expect(isAlive(firstChild)).toBe(false), 5000);
  });

  it("replaces a service that runs but stopped answering", async () => {
    let healthy = true;
    const pids = supervise("exec sleep 60", {
      isHealthy: async () => healthy,
      failedChecksBeforeRestart: 2,
    });
    await vi.waitFor(() => expect(pids()).toHaveLength(1), 5000);
    await new Promise((resolve) => {
      setTimeout(resolve, 80);
    });
    healthy = false;
    await vi.waitFor(() => expect(pids().length).toBeGreaterThan(1), 5000);
    expect(isAlive(pids()[0])).toBe(false);
  });

  it("does not replace a service that is still starting", async () => {
    const pids = supervise("exec sleep 60", {
      isHealthy: async () => false,
      failedChecksBeforeRestart: 1,
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    expect(pids()).toHaveLength(1);
  });

  it("retries a command that cannot be started", async () => {
    const start = vi.fn(() =>
      spawn("/no/such/command", [], getProcessTreeSpawnOptions({})),
    );
    supervise("", { start });
    await vi.waitFor(() => expect(start.mock.calls.length).toBeGreaterThan(2));
  });

  it("stops the service and does not start it again", async () => {
    const pids = supervise("exec sleep 60");
    await vi.waitFor(() => expect(pids()).toHaveLength(1), 5000);
    await stop();
    expect(isAlive(pids()[0])).toBe(false);
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    expect(pids()).toHaveLength(1);
  });
});
