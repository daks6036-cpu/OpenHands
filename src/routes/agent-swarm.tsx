import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  Activity,
  Bot,
  Check,
  Copy,
  Layers,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { BRAND } from "#/utils/brand";
import {
  clearActivity,
  getControlPlaneState,
  getSwarm,
  listRepos,
  runLoopNow,
  startLoop,
  startSwarm,
  stopLoop,
  type ControlPlaneState,
  type SwarmRun,
} from "#/utils/control-plane";
import "#/styles/brand.css";

const TABS = [
  ["swarm", "Agent swarm"],
  ["always-on", "24/7 agent"],
  ["activity", "What it did"],
] as const;

const STATUS_TONE: Record<string, string> = {
  running: "text-[color:var(--ec-warn)]",
  starting: "text-[color:var(--ec-bone-dim)]",
  done: "text-[color:var(--ec-ok)]",
  finished: "text-[color:var(--ec-ok)]",
  failed: "text-[color:var(--ec-bad)]",
  error: "text-[color:var(--ec-bad)]",
  timeout: "text-[color:var(--ec-warn)]",
  active: "text-[color:var(--ec-ok)]",
  stopped: "text-[color:var(--ec-bone-faint)]",
};

function statusTone(status: string) {
  return STATUS_TONE[status] ?? "text-[color:var(--ec-bone-dim)]";
}

export default function AgentsPage() {
  const navigate = useNavigate();
  const params = useParams();
  // The address holds the tab, so the sidebar can link to it.
  const tab = TABS.find(([value]) => value === params.tab)?.[0] ?? "swarm";
  const [state, setState] = useState<ControlPlaneState | null>(null);
  const [repos, setRepos] = useState<{ name: string; path: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [goal, setGoal] = useState("");
  const [workers, setWorkers] = useState(4);
  const [preset, setPreset] = useState("all");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [starting, setStarting] = useState(false);
  const [run, setRun] = useState<SwarmRun | null>(null);
  const [copied, setCopied] = useState(false);

  const [loopGoal, setLoopGoal] = useState("");
  const [loopRepo, setLoopRepo] = useState("");
  const [interval, setIntervalMinutes] = useState(30);
  const [loopWorkers, setLoopWorkers] = useState(1);
  const [loopPreset, setLoopPreset] = useState("all");
  const [loopBusy, setLoopBusy] = useState(false);

  const pollRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await getControlPlaneState();
      setState(next);
      setError(null);
      setRun((current) => current ?? next.swarms[0] ?? null);
      listRepos()
        .then((result) => setRepos(result.repos))
        .catch(() => undefined);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not reach the control plane.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!run || run.status !== "running") {
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = null;
      return;
    }
    pollRef.current = window.setInterval(() => {
      void getSwarm(run.id)
        .then((result) => {
          setRun(result.run);
          if (result.run.status !== "running") void refresh();
        })
        .catch(() => undefined);
    }, 5_000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [run?.id, run?.status, refresh]);

  const launch = async () => {
    setStarting(true);
    setNotice(null);
    setCopied(false);
    try {
      const result = await startSwarm({
        goal,
        workers,
        preset,
        repo: repo || undefined,
        branch: branch || undefined,
      });
      setRun(result.run);
      setNotice(
        `${result.run.workersStarted ?? 0} agents started on ${result.run.provider} (${result.run.model}).`,
      );
      await refresh();
    } catch (cause) {
      setNotice(
        cause instanceof Error ? cause.message : "The swarm did not start.",
      );
    } finally {
      setStarting(false);
    }
  };

  const copyCombined = async () => {
    if (!run?.combined) return;
    try {
      await navigator.clipboard.writeText(run.combined);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const addLoop = async (runNow: boolean) => {
    setLoopBusy(true);
    setNotice(null);
    try {
      await startLoop({
        goal: loopGoal,
        intervalMinutes: interval,
        repo: loopRepo || undefined,
        runNow,
        workers: loopWorkers,
        preset: loopPreset,
      });
      setNotice(
        runNow
          ? loopWorkers > 1
            ? `Worker saved. It is deploying ${loopWorkers} agents now.`
            : "Loop saved. The first run has started."
          : `Loop saved. It ${loopWorkers > 1 ? `deploys ${loopWorkers} agents` : "runs"} on the next tick.`,
      );
      await refresh();
    } catch (cause) {
      setNotice(
        cause instanceof Error ? cause.message : "The loop was not saved.",
      );
    } finally {
      setLoopBusy(false);
    }
  };

  const runNow = async (id: string) => {
    try {
      await runLoopNow(id);
      await refresh();
    } catch (cause) {
      setNotice(
        cause instanceof Error ? cause.message : "The run did not start.",
      );
    }
  };

  const stop = async (id: string) => {
    try {
      await stopLoop(id);
      await refresh();
    } catch (cause) {
      setNotice(
        cause instanceof Error ? cause.message : "Could not stop the loop.",
      );
    }
  };

  const maxWorkers = state?.limits?.maxSwarmWorkers ?? 500;
  const maxLoopWorkers = state?.limits?.maxLoopWorkers ?? 50;
  const loops = state?.loops ?? [];
  const activity = state?.activity ?? [];
  const providerCount = state?.providers.length ?? 0;
  const subagents = state?.subagents ?? [];
  const presets = state?.swarmPresets ?? [
    {
      id: "all",
      label: "All-round team",
      description: "Every subagent role, in order.",
      size: 25,
    },
  ];
  const activePreset = presets.find((item) => item.id === preset) ?? presets[0];
  const activeLoopPreset =
    presets.find((item) => item.id === loopPreset) ?? presets[0];

  return (
    <div className="ec-surface custom-scrollbar-always h-full overflow-y-auto">
      <div className="ec-page relative mx-auto max-w-6xl px-6 py-10 lg:px-10">
        <div
          className="ec-grid pointer-events-none absolute inset-0"
          aria-hidden="true"
        />

        <header className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark size={30} />
            <div>
              <p className="ec-label">Agents</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Swarm and always-on work
              </h1>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {state?.account ? (
              <span className="ec-chip" data-testid="agents-account">
                {state.account.email}
              </span>
            ) : null}
            <span className="ec-chip">
              <span
                className={`size-1.5 rounded-full ${providerCount ? "bg-[color:var(--ec-ok)]" : "bg-[color:var(--ec-bad)]"}`}
              />
              {providerCount} key{providerCount === 1 ? "" : "s"}
            </span>
            <Link to="/providers" className="ec-button h-9 px-3 text-xs">
              Providers
            </Link>
            <button
              type="button"
              onClick={() => void refresh()}
              className="ec-button h-9 px-3 text-xs"
            >
              <RefreshCw
                className={`size-3.5 ${loading ? "animate-spin" : ""}`}
              />{" "}
              Refresh
            </button>
          </div>
        </header>

        {error ? (
          <p
            role="alert"
            className="relative mt-6 rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-4 py-3 text-sm text-[#ffb4ae]"
          >
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="ec-mono relative mt-6 rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-4 py-2.5 text-[11.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
            {notice}
          </p>
        ) : null}

        <div className="ec-tabs-scroll relative mt-8 flex gap-1 overflow-x-auto border-b border-[color:var(--ec-line)]">
          {TABS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() =>
                navigate(value === "swarm" ? "/agents" : `/agents/${value}`)
              }
              data-testid={`agents-tab-${value}`}
              className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] transition-colors sm:px-4 sm:text-sm ${
                tab === value
                  ? "border-[color:var(--ec-acid)] text-[color:var(--ec-bone)]"
                  : "border-transparent text-[color:var(--ec-bone-faint)] hover:text-[color:var(--ec-bone-dim)]"
              }`}
            >
              {value === "swarm" ? <Layers className="size-3.5" /> : null}
              {value === "always-on" ? <Radio className="size-3.5" /> : null}
              {value === "activity" ? <Activity className="size-3.5" /> : null}
              {label}
            </button>
          ))}
        </div>

        {tab === "swarm" ? (
          <div className="relative mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <section className="ec-panel ec-tick p-6">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-[color:var(--ec-acid)]" />
                <h2 className="text-base font-semibold">Start a swarm</h2>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                Each worker gets its own real conversation and its own focus —
                implementation, tests, review, build, docs. The panel joins
                their final answers into one result.
              </p>

              <div className="mt-5 flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Shared goal</span>
                  <textarea
                    className="ec-input h-24 resize-none py-2.5"
                    value={goal}
                    onChange={(event) => setGoal(event.target.value)}
                    placeholder="Add CSV export to the reports page and cover it with tests."
                    data-testid="swarm-goal"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Team plan</span>
                  <select
                    className="ec-input"
                    value={activePreset.id}
                    onChange={(event) => setPreset(event.target.value)}
                    data-testid="swarm-preset"
                  >
                    {presets.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label} · {item.size} roles
                      </option>
                    ))}
                  </select>
                  <span className="ec-mono text-[10.5px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                    {activePreset.description}
                  </span>
                </label>

                <label className="flex flex-col gap-2">
                  <span className="ec-label">Agents: {workers}</span>
                  <input
                    type="range"
                    min={1}
                    max={maxWorkers}
                    value={workers}
                    onChange={(event) => setWorkers(Number(event.target.value))}
                    className="w-full accent-[color:var(--ec-acid)]"
                    data-testid="swarm-workers"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[4, 12, 25, 50, 100, maxWorkers].map((count) => (
                      <button
                        key={count}
                        type="button"
                        onClick={() => setWorkers(count)}
                        className={`ec-button h-7 px-2 text-[10.5px] ${workers === count ? "ec-button-primary" : ""}`}
                      >
                        {count}
                      </button>
                    ))}
                  </div>
                  <span className="ec-mono text-[10.5px] text-[color:var(--ec-bone-faint)]">
                    1–{maxWorkers} agents. The server opens their conversations
                    in small batches. Each one is a full run, so more agents
                    cost more tokens. Very large swarms can run this server out
                    of memory.
                  </span>
                </label>

                {repos.length ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Use a connected project</span>
                    <select
                      className="ec-input"
                      value={
                        repos.some((item) => item.name === repo) ? repo : ""
                      }
                      onChange={(event) => {
                        setRepo(event.target.value);
                        if (event.target.value) setBranch(branch || "main");
                      }}
                      data-testid="swarm-project"
                    >
                      <option value="">No project (scratch workspace)</option>
                      {repos.map((item) => (
                        <option key={item.name} value={item.name}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Repository (optional)</span>
                    <input
                      className="ec-input"
                      value={repo}
                      onChange={(event) => setRepo(event.target.value)}
                      placeholder="owner/repo or an imported project"
                      spellCheck={false}
                      data-testid="swarm-repo"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Branch</span>
                    <input
                      className="ec-input"
                      value={branch}
                      onChange={(event) => setBranch(event.target.value)}
                      placeholder="main"
                      spellCheck={false}
                    />
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => void launch()}
                  disabled={starting || goal.trim().length < 4}
                  className="ec-button ec-button-primary mt-1 self-start"
                  data-testid="swarm-start"
                >
                  {starting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Layers className="size-4" />
                  )}
                  Start {workers} agent{workers === 1 ? "" : "s"}
                </button>
              </div>
            </section>

            <section className="flex flex-col gap-4">
              {subagents.length ? (
                <div className="ec-card p-5" data-testid="subagent-roster">
                  <div className="flex items-center gap-2">
                    <Bot className="size-4 text-[color:var(--ec-bone-dim)]" />
                    <p className="text-sm font-semibold">Subagent roster</p>
                    <span className="ec-chip ml-auto">
                      {subagents.length} subagents
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    Every subagent gets its own real conversation and its own
                    focus. Large swarms add extra passes of the same roster. You
                    can also add other coding agents as MCP tools on the MCP
                    &amp; Skills page.
                  </p>
                  <ul className="mt-3 flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
                    {subagents.map((role) => (
                      <li
                        key={role.id}
                        className="rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-2.5 py-1.5"
                      >
                        <p className="text-[12px] font-medium">{role.title}</p>
                        <p className="text-[11px] leading-snug text-[color:var(--ec-bone-faint)]">
                          {role.focus}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="ec-card p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Bot className="size-4 text-[color:var(--ec-bone-dim)]" />
                  <p className="text-sm font-semibold">Latest run</p>
                  {run ? (
                    <span
                      className={`ec-mono ml-auto text-[10.5px] uppercase tracking-[0.12em] ${statusTone(run.status)}`}
                    >
                      {run.status}
                    </span>
                  ) : null}
                </div>

                {!run ? (
                  <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    No swarm yet. Start one on the left. The server runs it on
                    the first stored key that answers, or on the model the app
                    already uses.
                  </p>
                ) : (
                  <>
                    <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                      {run.goal}
                    </p>
                    <p className="ec-mono mt-2 text-[10.5px] text-[color:var(--ec-bone-faint)]">
                      {run.provider} · {run.model} · started{" "}
                      {new Date(run.startedAt).toLocaleTimeString()}
                    </p>

                    <ul className="mt-4 flex flex-col gap-2">
                      {run.workers.slice(0, 40).map((worker) => (
                        <li
                          key={worker.index}
                          className="flex items-start gap-2.5 rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2"
                        >
                          <span className="ec-mono mt-0.5 text-[10.5px] text-[color:var(--ec-bone-faint)]">
                            {String(worker.index + 1).padStart(2, "0")}
                          </span>
                          <div className="min-w-0 flex-1">
                            {worker.title ? (
                              <p className="text-[12.5px] font-medium">
                                {worker.title}
                              </p>
                            ) : null}
                            <p className="break-words text-[11.5px] leading-snug text-[color:var(--ec-bone-dim)]">
                              {worker.role}
                            </p>
                            {worker.error ? (
                              <p className="mt-0.5 break-words text-[11.5px] text-[#ffb4ae]">
                                {worker.error}
                              </p>
                            ) : null}
                          </div>
                          <span
                            className={`ec-mono text-[10px] uppercase tracking-[0.1em] ${statusTone(worker.status)}`}
                          >
                            {worker.status}
                          </span>
                          {worker.conversationId ? (
                            <Link
                              to={`/conversations/${worker.conversationId}`}
                              className="ec-mono text-[10px] uppercase tracking-[0.1em] text-[color:var(--ec-acid)] hover:underline"
                            >
                              open
                            </Link>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    {run.workers.length > 40 ? (
                      <p className="ec-mono mt-2 text-[10.5px] text-[color:var(--ec-bone-faint)]">
                        Showing 40 of {run.workers.length} agents. The combined
                        result below holds every answer.
                      </p>
                    ) : null}
                  </>
                )}
              </div>

              {run?.combined ? (
                <div className="ec-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">Combined result</p>
                    <button
                      type="button"
                      onClick={() => void copyCombined()}
                      className="ec-button h-8 px-2.5 text-[11px]"
                      data-testid="swarm-copy"
                    >
                      {copied ? (
                        <Check className="size-3" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                      {copied ? "copied" : "copy"}
                    </button>
                  </div>
                  <pre className="ec-mono mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--ec-line)] bg-black/40 p-3 text-[11.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    {run.combined}
                  </pre>
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        {tab === "always-on" ? (
          <div className="relative mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <section className="ec-panel ec-tick p-6">
              <div className="flex items-center gap-2">
                <Radio className="size-4 text-[color:var(--ec-acid)]" />
                <h2 className="text-base font-semibold">
                  A loop that keeps working
                </h2>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                The loop lives in the server process, not the tab. It starts a
                real agent run on your interval and never asks for approval. It
                uses this account&apos;s keys, or the model from the app
                settings when no key works. Each run continues from the last
                report. Saved loops start again after a server restart.
              </p>

              <div className="mt-5 flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Standing goal</span>
                  <textarea
                    className="ec-input h-24 resize-none py-2.5"
                    value={loopGoal}
                    onChange={(event) => setLoopGoal(event.target.value)}
                    placeholder="Keep the build green. Fix failing tests and report each change."
                    data-testid="loop-goal"
                  />
                </label>
                {repos.length ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Use a connected project</span>
                    <select
                      className="ec-input"
                      value={
                        repos.some((item) => item.name === loopRepo)
                          ? loopRepo
                          : ""
                      }
                      onChange={(event) => setLoopRepo(event.target.value)}
                      data-testid="loop-project"
                    >
                      <option value="">No project (scratch workspace)</option>
                      {repos.map((item) => (
                        <option key={item.name} value={item.name}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-[1.3fr_0.7fr_0.8fr]">
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Repository (optional)</span>
                    <input
                      className="ec-input"
                      value={loopRepo}
                      onChange={(event) => setLoopRepo(event.target.value)}
                      placeholder="owner/repo or an imported project"
                      spellCheck={false}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Every (minutes)</span>
                    <input
                      className="ec-input"
                      type="number"
                      min={1}
                      max={1440}
                      value={interval}
                      onChange={(event) =>
                        setIntervalMinutes(Number(event.target.value))
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="ec-label">Agents per run</span>
                    <input
                      className="ec-input"
                      type="number"
                      min={1}
                      max={maxLoopWorkers}
                      value={loopWorkers}
                      onChange={(event) =>
                        setLoopWorkers(
                          Math.max(
                            1,
                            Math.min(
                              maxLoopWorkers,
                              Number(event.target.value) || 1,
                            ),
                          ),
                        )
                      }
                      data-testid="loop-workers"
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">
                    Team plan (when 2 or more agents run)
                  </span>
                  <select
                    className="ec-input"
                    value={activeLoopPreset.id}
                    onChange={(event) => setLoopPreset(event.target.value)}
                    data-testid="loop-preset"
                  >
                    {presets.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label} · {item.size} roles
                      </option>
                    ))}
                  </select>
                </label>
                <p className="ec-mono text-[10.5px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                  More than one agent turns the loop into a scheduled worker: it
                  deploys a full swarm on every tick, up to {maxLoopWorkers} at
                  once. The app deploys them; you can close the tab.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void addLoop(true)}
                    disabled={loopBusy || loopGoal.trim().length < 4}
                    className="ec-button ec-button-primary"
                    data-testid="loop-start"
                  >
                    {loopBusy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Play className="size-4" />
                    )}
                    Start and run now
                  </button>
                  <button
                    type="button"
                    onClick={() => void addLoop(false)}
                    disabled={loopBusy || loopGoal.trim().length < 4}
                    className="ec-button"
                  >
                    Start on schedule
                  </button>
                </div>
              </div>
            </section>

            <section className="flex flex-col gap-3">
              {loops.length === 0 ? (
                <div className="ec-card p-5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  No loop is running. A loop is the closest real form of “24/7”:
                  it keeps working while the tab is closed, on the server that
                  hosts this app.
                </div>
              ) : (
                loops.map((loop) => (
                  <div
                    key={loop.id}
                    className="ec-card p-5"
                    data-testid="loop-row"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="size-2 rounded-full bg-[color:var(--ec-ok)]" />
                      <p className="min-w-0 flex-1 truncate text-sm font-medium">
                        {loop.goal}
                      </p>
                      <span
                        className={`ec-mono text-[10.5px] uppercase tracking-[0.12em] ${statusTone(loop.running ? "running" : loop.status)}`}
                        data-testid="loop-status"
                      >
                        {loop.running ? "working now" : loop.status}
                      </span>
                    </div>
                    <p className="ec-mono mt-2 text-[10.5px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                      every {loop.intervalMinutes} min ·{" "}
                      {(loop.workers ?? 1) > 1
                        ? `${loop.workers} agents per run`
                        : "1 agent per run"}{" "}
                      · {loop.runs} run
                      {loop.runs === 1 ? "" : "s"}
                      {loop.lastRunAt
                        ? ` · last ${new Date(loop.lastRunAt).toLocaleTimeString()}`
                        : ""}
                      {loop.nextRunAt
                        ? ` · next ${new Date(loop.nextRunAt).toLocaleTimeString()}`
                        : ""}
                    </p>
                    {loop.lastError ? (
                      <p className="mt-1 break-words text-[11.5px] text-[#ffb4ae]">
                        {loop.lastError}
                      </p>
                    ) : null}
                    {loop.lastReport ? (
                      <p
                        className="mt-1 line-clamp-3 break-words text-[11.5px] text-[color:var(--ec-bone-dim)]"
                        data-testid="loop-report"
                      >
                        {loop.lastReport}
                      </p>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void runNow(loop.id)}
                        disabled={loop.running}
                        className="ec-button h-8 px-2.5 text-[11px]"
                      >
                        <Play className="size-3" /> Run now
                      </button>
                      <button
                        type="button"
                        onClick={() => void stop(loop.id)}
                        className="ec-button h-8 px-2.5 text-[11px]"
                      >
                        <Square className="size-3" /> Stop
                      </button>
                      {loop.lastConversationId ? (
                        <Link
                          to={`/conversations/${loop.lastConversationId}`}
                          className="ec-button h-8 px-2.5 text-[11px]"
                        >
                          Last run
                        </Link>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        ) : null}

        {tab === "activity" ? (
          <section className="relative mt-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold">Activity log</h2>
              <button
                type="button"
                onClick={() => void clearActivity().then(() => refresh())}
                className="ec-button h-8 px-2.5 text-[11px]"
              >
                <Trash2 className="size-3" /> Clear
              </button>
            </div>
            {activity.length === 0 ? (
              <p className="ec-card mt-4 p-5 text-sm text-[color:var(--ec-bone-dim)]">
                Nothing yet. Every key save, connector install, clone, push,
                swarm and loop run writes a line here.
              </p>
            ) : (
              <ul className="mt-4 flex flex-col gap-2">
                {activity.map((entry) => (
                  <li
                    key={entry.id}
                    data-testid="activity-row"
                    className="flex items-start gap-3 rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] px-4 py-3"
                  >
                    <span className="ec-mono mt-0.5 shrink-0 text-[10.5px] text-[color:var(--ec-bone-faint)]">
                      {new Date(entry.at).toLocaleTimeString()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium">{entry.title}</p>
                      <p className="mt-0.5 break-words text-[12px] text-[color:var(--ec-bone-dim)]">
                        {entry.detail}
                      </p>
                    </div>
                    <span
                      className={`ec-mono shrink-0 text-[10px] uppercase tracking-[0.1em] ${statusTone(entry.status)}`}
                    >
                      {entry.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        <footer className="ec-mono mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <span>{BRAND.name}</span>
          <span className="flex gap-4">
            <Link to="/providers" className="hover:text-[color:var(--ec-bone)]">
              Providers →
            </Link>
            <Link
              to="/integrations"
              className="hover:text-[color:var(--ec-bone)]"
            >
              Integrations →
            </Link>
          </span>
        </footer>
      </div>
    </div>
  );
}
