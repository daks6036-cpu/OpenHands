/**
 * Scheduler for the standing "24/7" loops of the Evercode control plane.
 *
 * A loop is one saved goal that runs again and again without anyone watching.
 * Every step is written through `save`, so after a restart the loop continues
 * from what was stored: a run that was in progress is watched again, and a run
 * that became due while the server was down starts right away.
 *
 * The engine never stops a loop by itself. Failures and the daily run limit
 * only move the next run later. The only way to end a loop is `remove`.
 */

const MINUTE_MS = 60_000;

/** Longest text of one report handed to the next run and kept in storage. */
const REPORT_LIMIT = 4000;

/**
 * @typedef {{ kind: "conversation" | "swarm", id: string }} RunRef
 * @typedef {{ state: "running" }
 *   | { state: "done" | "failed" | "stopped", report: string }} RunOutcome
 */

/**
 * @param {object} deps
 * @param {(loop: any) => Promise<RunRef & { conversationId: string | null, detail: string }>} deps.startRun
 * @param {(run: RunRef) => Promise<RunOutcome>} deps.checkRun - May throw while
 *   the Agent Server is unreachable; the run then counts as still running.
 * @param {(run: RunRef) => Promise<void>} deps.stopRun
 * @param {(accountId: string) => Promise<void>} deps.save
 * @param {(entry: Record<string, unknown>) => Promise<unknown>} deps.log
 * @param {(accountId: string, work: () => Promise<void>) => Promise<void>} deps.inAccount
 * @param {{ runsPerDay: number, failuresBeforeSlowdown: number,
 *   runTimeoutMs: number, pollMs: number }} deps.limits
 */
export function createLoopEngine({
  startRun,
  checkRun,
  stopRun,
  save,
  log,
  inAccount,
  limits,
}) {
  /** @type {Map<string, any>} */
  const loops = new Map();

  const forAccount = (accountId) =>
    [...loops.values()].filter((loop) => loop.accountId === accountId);

  const report = (loop, entry) =>
    log({ kind: "loop", ref: loop.id, ...entry }).catch((cause) =>
      console.error(`[evercode] loop log failed: ${cause.message}`),
    );

  /** Set the one timer a loop has: the next check of a run, or the next run. */
  function arm(loop) {
    clearTimeout(loop.timer);
    if (loops.get(loop.id) !== loop || loop.status !== "active") return;
    const delay = loop.current
      ? limits.pollMs
      : Math.max(0, Date.parse(loop.nextRunAt) - Date.now());
    loop.timer = setTimeout(() => void step(loop), delay);
    loop.timer.unref?.();
  }

  async function step(loop) {
    if (loop.busy) return;
    loop.busy = true;
    try {
      await inAccount(loop.accountId, () =>
        loop.current ? poll(loop) : start(loop),
      );
    } catch (cause) {
      // For example a full disk while saving. Keep the schedule alive.
      console.error(`[evercode] loop ${loop.id}: ${cause.message}`);
      if (!loop.current) scheduleIn(loop, MINUTE_MS);
    } finally {
      loop.busy = false;
      arm(loop);
    }
  }

  function scheduleIn(loop, delayMs) {
    loop.nextRunAt = new Date(Date.now() + delayMs).toISOString();
  }

  async function start(loop) {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (loop.day !== today) {
      loop.day = today;
      loop.dailyRuns = 0;
    }
    if (loop.dailyRuns >= limits.runsPerDay) {
      loop.nextRunAt = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
      ).toISOString();
      loop.lastError = `The limit of ${limits.runsPerDay} runs per day is reached. The loop continues by itself after midnight UTC.`;
      await report(loop, {
        kind: "alert",
        alertKind: "loopLimit",
        title: "Loop waits for tomorrow: daily run limit reached",
        detail: `${loop.goal.slice(0, 140)} — ${loop.lastError}`,
        status: "warning",
      });
      await save(loop.accountId);
      return;
    }

    loop.dailyRuns += 1;
    loop.runs += 1;
    loop.lastRunAt = now.toISOString();
    // Count the run before it starts, so a crash here cannot repeat it forever.
    await save(loop.accountId);
    let run;
    try {
      run = await startRun(loop);
    } catch (cause) {
      await fail(loop, cause.message, { started: false });
      return;
    }
    if (loops.get(loop.id) !== loop) {
      // The loop was stopped while its run was being created.
      await stopRun(run).catch(() => undefined);
      return;
    }
    loop.current = { kind: run.kind, id: run.id, startedAt: loop.lastRunAt };
    loop.nextRunAt = null;
    loop.lastConversationId = run.conversationId;
    await report(loop, {
      title: `Loop run ${loop.runs} started`,
      detail: `${loop.goal.slice(0, 160)} · ${run.detail}`,
      status: "started",
    });
    await save(loop.accountId);
  }

  async function poll(loop) {
    const { current } = loop;
    const outcome = await checkRun(current).catch(() => ({ state: "running" }));
    if (loops.get(loop.id) !== loop) return;

    if (outcome.state === "running") {
      const age = Date.now() - Date.parse(current.startedAt);
      if (age < limits.runTimeoutMs) return;
      await stopRun(current).catch(() => undefined);
      loop.lastRunTimedOut = true;
      await fail(
        loop,
        `Stopped after ${Math.round(limits.runTimeoutMs / MINUTE_MS)} minutes without a result.`,
        { started: true },
      );
      return;
    }
    loop.lastRunTimedOut = false;
    if (outcome.state === "failed") {
      await fail(loop, outcome.report, { started: true });
      return;
    }

    scheduleAfterRun(loop);
    loop.failures = 0;
    loop.lastError = null;
    if (outcome.state === "done") {
      loop.lastReport = outcome.report.slice(0, REPORT_LIMIT);
    }
    await report(loop, {
      title: `Loop run ${loop.runs} ${outcome.state === "done" ? "reported" : "was stopped"}`,
      detail: outcome.report.slice(0, 600),
      status: outcome.state,
    });
    await save(loop.accountId);
  }

  /** The interval counts from the start of a run; a long run is followed at once. */
  function scheduleAfterRun(loop) {
    const due = Date.parse(loop.lastRunAt) + loop.intervalMinutes * MINUTE_MS;
    loop.current = null;
    scheduleIn(loop, Math.max(0, due - Date.now()));
  }

  async function fail(loop, message, { started }) {
    loop.failures += 1;
    loop.lastError = message;
    scheduleAfterRun(loop);
    if (!started) {
      // Nothing ran, so nothing was spent: a server or provider is away. Try
      // again soon even when the interval is a day, then less and less often.
      scheduleIn(loop, Math.min(60, 2 ** (loop.failures - 1)) * MINUTE_MS);
    } else if (loop.failures >= limits.failuresBeforeSlowdown) {
      scheduleIn(loop, Math.max(60, loop.intervalMinutes) * MINUTE_MS);
    }
    await report(loop, {
      title: `Loop run ${loop.runs} failed`,
      detail: `${loop.goal.slice(0, 140)} — ${message}`,
      status: "failed",
    });
    if (loop.failures === limits.failuresBeforeSlowdown) {
      await report(loop, {
        kind: "alert",
        alertKind: "loopLimit",
        title: `Loop failed ${loop.failures} times in a row`,
        detail: `${loop.goal.slice(0, 140)} — it keeps trying, but less often. Last problem: ${message}`,
        status: "warning",
      });
    }
    await save(loop.accountId);
  }

  function add(accountId, saved) {
    const loop = {
      runs: 0,
      failures: 0,
      day: null,
      dailyRuns: 0,
      lastRunAt: null,
      lastConversationId: null,
      lastError: null,
      lastReport: null,
      lastRunTimedOut: false,
      current: null,
      ...saved,
      accountId,
      busy: false,
      timer: null,
    };
    if (!loop.current && !loop.nextRunAt) scheduleIn(loop, 0);
    loops.set(loop.id, loop);
    arm(loop);
    return loop;
  }

  return {
    /** Add a new loop, or put a stored one back on its schedule. */
    add,
    get: (id) => loops.get(id) ?? null,
    forAccount,

    /** Start the next run now. Returns false when a run is already going. */
    runNow(loop) {
      if (loop.busy || loop.current) return false;
      if (loop.status !== "active") {
        loop.status = "active";
        loop.failures = 0;
      }
      scheduleIn(loop, 0);
      arm(loop);
      return true;
    },

    /** End a loop and the run it has in progress. */
    async remove(loop) {
      clearTimeout(loop.timer);
      loops.delete(loop.id);
      if (loop.current) await stopRun(loop.current).catch(() => undefined);
    },

    /** The record to store: everything a restart needs. */
    stored(loop) {
      const { busy: _busy, timer: _timer, ...record } = loop;
      return record;
    },
  };
}

/** The goal, and what the run before this one reported. */
export function loopGoalWithHistory(loop) {
  if (!loop.lastReport) return loop.goal;
  return [
    loop.goal,
    "",
    "Report from the previous run. Continue from it and do not repeat finished work:",
    loop.lastReport,
  ].join("\n");
}

/**
 * The message that starts one run with a single agent. Nobody reads along, so
 * it also says what a person would have said on the way: check the work, tick
 * it off, and do not let one hard item stop everything that comes after it.
 */
export function loopRunPrompt(loop, folder) {
  const branch = loop.branch ? ` (branch ${loop.branch})` : "";
  return [
    loop.repo ? `Repository: ${loop.repo}${branch}.` : "",
    `Standing goal: ${loopGoalWithHistory(loop)}`,
    "",
    `Folder: ${folder}`,
    "Run one cycle. Do the next useful piece of work. Do not ask for approval.",
    "Nobody watches this run, so check your own work: run the code and its tests, and fix what fails before you stop.",
    "If the work comes from a list, such as a TODO file, mark each item you finished in that file before you stop. The next run starts with the first open item.",
    "If something still fails after three attempts, stop working on it. Mark it as stuck in the list, say in one line what fails, and leave it for a person. The next run goes on with the item after it.",
    "Report what changed, what you checked, and what is still open.",
    // Last, because small models follow the last instruction best. Without it
    // the next run would spend all its time on the same item again.
    loop.lastRunTimedOut
      ? "\nImportant: the last run ran out of time on the first open item. Do not work on that item again. Your first step: change its [ ] to [stuck] in the list. Your second step: do the open item after it."
      : null,
  ]
    .filter((line, index) => line || (line === "" && index > 0))
    .join("\n");
}
