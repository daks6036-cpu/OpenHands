import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLoopEngine,
  loopGoalWithHistory,
  loopRunPrompt,
} from "../../scripts/evercode-loops.mjs";

const MINUTE = 60_000;
const START = Date.parse("2026-01-10T10:00:00.000Z");

type Outcome =
  | { state: "running" }
  | { state: "done" | "failed" | "stopped"; report: string };

function setup(limits: Record<string, number> = {}) {
  let nextId = 0;
  const outcomes = new Map<string, Outcome>();
  const startRun = vi.fn(async (_loop: { lastReport: string | null }) => {
    nextId += 1;
    const id = `run-${nextId}`;
    outcomes.set(id, { state: "running" });
    return {
      kind: "conversation" as const,
      id,
      conversationId: id,
      detail: "model",
    };
  });
  const checkRun = vi.fn(async ({ id }: { id: string }) => outcomes.get(id)!);
  const stopRun = vi.fn(async (_run: { id: string }) => undefined);
  const log = vi.fn(async (_entry: Record<string, unknown>) => undefined);
  let stored: Record<string, unknown>[] = [];
  const engine = createLoopEngine({
    startRun,
    checkRun,
    stopRun,
    log,
    save: async (accountId: string) => {
      stored = structuredClone(engine.forAccount(accountId).map(engine.stored));
    },
    inAccount: (_accountId: string, work: () => Promise<void>) => work(),
    limits: {
      runsPerDay: 200,
      failuresBeforeSlowdown: 5,
      runTimeoutMs: 120 * MINUTE,
      pollMs: 10_000,
      ...limits,
    },
  });
  const add = (extra: Record<string, unknown> = {}) =>
    engine.add("account", {
      id: "loop",
      goal: "Keep improving",
      intervalMinutes: 30,
      status: "active",
      nextRunAt: new Date(Date.now()).toISOString(),
      ...extra,
    });
  return {
    engine,
    add,
    startRun,
    checkRun,
    stopRun,
    log,
    outcomes,
    saved: () => stored,
  };
}

const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * MINUTE);

describe("evercode loop engine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  it("waits for a long run instead of starting a second one beside it", async () => {
    const t = setup();
    t.add();
    await minutes(95);
    expect(t.startRun).toHaveBeenCalledTimes(1);

    t.outcomes.set("run-1", { state: "done", report: "part one" });
    await minutes(1);
    expect(t.startRun).toHaveBeenCalledTimes(2);
  });

  it("counts the interval from the start of the run", async () => {
    const t = setup();
    const loop = t.add();
    await minutes(5);
    t.outcomes.set("run-1", { state: "done", report: "ok" });
    await minutes(1);
    expect(loop.nextRunAt).toBe(new Date(START + 30 * MINUTE).toISOString());
    await minutes(23);
    expect(t.startRun).toHaveBeenCalledTimes(1);
    await minutes(1);
    expect(t.startRun).toHaveBeenCalledTimes(2);
  });

  it("hands the last report to the next run", async () => {
    const t = setup();
    const loop = t.add();
    await minutes(1);
    t.outcomes.set("run-1", { state: "done", report: "Fixed the login page" });
    await minutes(30);
    expect(t.startRun).toHaveBeenCalledTimes(2);
    expect(loop.lastReport).toBe("Fixed the login page");
    expect(loopGoalWithHistory(loop)).toContain("Fixed the login page");
  });

  it("continues by itself the next day after the daily limit", async () => {
    const t = setup({ runsPerDay: 2 });
    t.checkRun.mockResolvedValue({ state: "done", report: "ok" });
    const loop = t.add();
    await minutes(5 * 60);
    expect(t.startRun).toHaveBeenCalledTimes(2);
    expect(loop.status).toBe("active");
    expect(loop.nextRunAt).toBe("2026-01-11T00:00:00.000Z");
    expect(
      t.log.mock.calls.filter(([entry]) => entry.kind === "alert"),
    ).toHaveLength(1);

    await minutes(9 * 60 + 1);
    expect(t.startRun).toHaveBeenCalledTimes(3);
  });

  it("keeps trying through a long outage and recovers without help", async () => {
    const t = setup();
    t.startRun.mockRejectedValue(new Error("connection refused"));
    const loop = t.add({ intervalMinutes: 24 * 60 });
    await minutes(3);
    // Tries again after 1 and 2 minutes, not after a full day.
    expect(t.startRun).toHaveBeenCalledTimes(3);

    await minutes(12 * 60);
    expect(loop.status).toBe("active");
    expect(t.startRun.mock.calls.length).toBeLessThan(25);

    t.startRun.mockResolvedValue({
      kind: "conversation",
      id: "run-1",
      conversationId: "run-1",
      detail: "",
    });
    t.outcomes.set("run-1", { state: "done", report: "back" });
    await minutes(61);
    expect(loop).toMatchObject({ failures: 0, lastError: null });
  });

  it("slows down when the runs themselves keep failing", async () => {
    const t = setup();
    t.checkRun.mockResolvedValue({ state: "failed", report: "bad key" });
    const loop = t.add({ intervalMinutes: 1 });
    await minutes(10);
    expect(t.startRun).toHaveBeenCalledTimes(5);
    expect(loop).toMatchObject({ status: "active", lastError: "bad key" });
    await minutes(60);
    expect(t.startRun).toHaveBeenCalledTimes(6);
  });

  it("forgets earlier failures after one good run", async () => {
    const t = setup();
    t.checkRun.mockResolvedValue({ state: "failed", report: "stuck" });
    const loop = t.add({ intervalMinutes: 1 });
    await minutes(3);
    expect(loop.failures).toBeGreaterThan(1);
    t.checkRun.mockResolvedValue({ state: "done", report: "ok" });
    await minutes(2);
    expect(loop.failures).toBe(0);
  });

  it("stops a run that never ends and goes on", async () => {
    const t = setup({ runTimeoutMs: 60 * MINUTE });
    const loop = t.add();
    await minutes(61);
    expect(t.stopRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: "run-1" }),
    );
    expect(t.startRun).toHaveBeenCalledTimes(2);
    expect(loop.current?.id).toBe("run-2");
  });

  it("remembers that the last run ran out of time until one finishes", async () => {
    const t = setup({ runTimeoutMs: 60 * MINUTE });
    const loop = t.add();
    await minutes(61);
    expect(t.saved()[0]).toMatchObject({ lastRunTimedOut: true });
    t.outcomes.set("run-2", { state: "done", report: "Item 2 is done." });
    await minutes(1);
    expect(loop.lastRunTimedOut).toBe(false);
  });

  it("treats an unreachable server as a run that is still going", async () => {
    const t = setup();
    const loop = t.add();
    await minutes(1);
    t.checkRun.mockRejectedValue(new Error("fetch failed"));
    await minutes(40);
    expect(loop.failures).toBe(0);
    expect(t.startRun).toHaveBeenCalledTimes(1);
  });

  it("watches the same run again after a restart", async () => {
    const before = setup();
    before.add();
    await minutes(1);
    const [record] = before.saved();
    expect(record).toMatchObject({ dailyRuns: 1, current: { id: "run-1" } });

    const after = setup();
    after.outcomes.set("run-1", { state: "done", report: "finished alone" });
    const loop = after.engine.add("account", record);
    await minutes(1);
    expect(after.startRun).not.toHaveBeenCalled();
    expect(loop.lastReport).toBe("finished alone");
    await minutes(30);
    expect(after.startRun).toHaveBeenCalledTimes(1);
  });

  it("starts a run that became due while the server was down", async () => {
    const t = setup();
    t.add({ nextRunAt: new Date(START - 5 * MINUTE).toISOString() });
    await vi.advanceTimersByTimeAsync(1);
    expect(t.startRun).toHaveBeenCalledTimes(1);
  });

  it("keeps a paused loop from an older version until it is started", async () => {
    const t = setup();
    const loop = t.add({ status: "paused", failures: 5 });
    await minutes(120);
    expect(t.startRun).not.toHaveBeenCalled();
    expect(t.engine.runNow(loop)).toBe(true);
    await minutes(1);
    expect(t.startRun).toHaveBeenCalledTimes(1);
    expect(loop).toMatchObject({ status: "active", failures: 0 });
  });

  it("refuses a second run now and ends the current run on stop", async () => {
    const t = setup();
    const loop = t.add();
    await minutes(1);
    expect(t.engine.runNow(loop)).toBe(false);
    await t.engine.remove(loop);
    expect(t.stopRun).toHaveBeenCalledTimes(1);
    await minutes(120);
    expect(t.startRun).toHaveBeenCalledTimes(1);
    expect(t.engine.forAccount("account")).toHaveLength(0);
  });

  it("stops a run whose loop was removed while it was being created", async () => {
    const t = setup();
    let finishCreate = (_run: unknown) => {};
    t.startRun.mockReturnValue(
      new Promise((resolve) => {
        finishCreate = resolve as typeof finishCreate;
      }) as never,
    );
    const loop = t.add();
    await minutes(1);
    await t.engine.remove(loop);
    finishCreate({ kind: "conversation", id: "late", conversationId: "late" });
    await minutes(1);
    expect(t.stopRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: "late" }),
    );
  });
});

describe("loopRunPrompt", () => {
  const loop = { goal: "Finish TODO.md", repo: null, branch: null };

  it("carries the goal and the report of the run before it", () => {
    const prompt = loopRunPrompt(
      { ...loop, lastReport: "Item 1 is done." },
      "/work/app",
    );
    expect(prompt).toMatch(/^Standing goal: Finish TODO\.md\n/);
    expect(prompt).toContain("Item 1 is done.");
  });

  it("names the repository and its branch first", () => {
    const project = { ...loop, repo: "me/app" };
    expect(loopRunPrompt(project, "/work/app")).toMatch(
      /^Repository: me\/app\.\n/,
    );
    expect(loopRunPrompt({ ...project, branch: "dev" }, "/work/app")).toMatch(
      /^Repository: me\/app \(branch dev\)\.\n/,
    );
  });

  it("names the folder, which a summary of a long run can lose", () => {
    expect(loopRunPrompt(loop, "/work/app")).toContain("\nFolder: /work/app\n");
  });

  it("tells the next run to leave the work that ran out of time", () => {
    expect(loopRunPrompt(loop, "/work/app")).not.toContain("out of time");
    expect(
      loopRunPrompt({ ...loop, lastRunTimedOut: true }, "/work/app"),
    ).toMatch(/ran out of time.*do the open item after it\.$/);
  });

  it("tells the agent to tick finished work and to leave stuck work", () => {
    const prompt = loopRunPrompt(loop, "/work/app");
    expect(prompt).toContain("mark each item you finished");
    expect(prompt).toContain("after three attempts");
  });
});
