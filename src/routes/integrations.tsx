import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Check, Copy, ExternalLink, Plug, Radio, Terminal } from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { SourcePanel } from "#/components/features/integrations/source-panel";
import { AgentsPanel } from "#/components/features/integrations/agents-panel";
import { BRAND } from "#/utils/brand";
import "#/styles/brand.css";

type Tab = "embed" | "source" | "schedule" | "agents" | "apps";

const APPS = [
  {
    name: "GitHub",
    detail: "Issues become work. Pull requests carry the run report.",
    href: "/mcp",
  },
  {
    name: "Slack",
    detail: "Send a task from a channel and get the result back there.",
    href: "/mcp",
  },
  {
    name: "Linear",
    detail: "Pick up a ticket, move it, comment with the diff.",
    href: "/mcp",
  },
  {
    name: "Notion",
    detail: "Read the spec page and write the summary back.",
    href: "/mcp",
  },
];

function CodeBlock({ code, testId }: { code: string; testId: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="relative rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-ink)]">
      <pre className="ec-mono overflow-x-auto px-4 py-4 text-[12px] leading-relaxed text-[color:var(--ec-bone-dim)]">
        {code}
      </pre>
      <button
        type="button"
        onClick={copy}
        data-testid={testId}
        className="ec-mono absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-md border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] px-2 py-1 text-[10.5px] uppercase tracking-[0.1em] text-[color:var(--ec-bone-dim)] hover:text-[color:var(--ec-bone)]"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {copied ? "copied" : "copy"}
      </button>
    </div>
  );
}

export default function IntegrationsPage() {
  const [tab, setTab] = useState<Tab>("embed");
  const origin = useMemo(() => window.location.origin, []);

  const embedCode = `<iframe
  src="${origin}/conversations"
  title="${BRAND.name} agent"
  style="width:100%;height:720px;border:1px solid #242722;border-radius:14px"
  allow="clipboard-read; clipboard-write"
></iframe>`;

  const handoffCode = `curl -X POST "${origin}/api/conversations" \\
  -H "Content-Type: application/json" \\
  -H "X-Session-API-Key: $AGENT_SESSION_KEY" \\
  -d '{"initial_message":"Fix the failing build in owner/repo"}'`;

  return (
    <div className="ec-surface custom-scrollbar-always h-full overflow-y-auto">
      <div className="ec-page relative mx-auto max-w-5xl px-6 py-10 lg:px-10">
        <div
          className="ec-grid pointer-events-none absolute inset-0"
          aria-hidden="true"
        />

        <header className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark size={30} />
            <div>
              <p className="ec-label">Integrations</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Put the agent inside your product
              </h1>
            </div>
          </div>
          <Link to="/automations" className="ec-button h-9 px-3 text-xs">
            <Radio className="size-3.5" /> Always-on runs
          </Link>
        </header>

        <div className="relative mt-8 flex gap-1 border-b border-[color:var(--ec-line)]">
          {(
            [
              ["embed", "Embed"],
              ["source", "Source in / out"],
              ["schedule", "24/7 runs"],
              ["agents", "Other agents"],
              ["apps", "Connected apps"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              data-testid={`integrations-tab-${value}`}
              className={`-mb-px border-b-2 px-4 py-2.5 text-sm transition-colors ${
                tab === value
                  ? "border-[color:var(--ec-acid)] text-[color:var(--ec-bone)]"
                  : "border-transparent text-[color:var(--ec-bone-faint)] hover:text-[color:var(--ec-bone-dim)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative mt-8">
          {tab === "embed" ? (
            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
              <section className="ec-panel p-6">
                <div className="flex items-center gap-2">
                  <Terminal className="size-4 text-[color:var(--ec-acid)]" />
                  <h2 className="text-base font-semibold">
                    One frame, full app
                  </h2>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[color:var(--ec-bone-dim)]">
                  Drop this into any page. It opens the same workspace, with the
                  same repositories, keys and running tasks. Nothing else to
                  install.
                </p>
                <div className="mt-4">
                  <CodeBlock
                    code={embedCode}
                    testId="integrations-copy-embed"
                  />
                </div>

                <h3 className="mt-8 text-sm font-semibold">
                  Send work from your backend
                </h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  Create a conversation without opening the UI. Use the session
                  key already on this server; do not put it in client code.
                </p>
                <div className="mt-3">
                  <CodeBlock
                    code={handoffCode}
                    testId="integrations-copy-handoff"
                  />
                </div>
              </section>

              <aside className="flex flex-col gap-4">
                <div className="ec-card p-5">
                  <p className="ec-label">Frame preview</p>
                  <div className="mt-3 overflow-hidden rounded-lg border border-[color:var(--ec-line)]">
                    <div className="flex items-center gap-1.5 border-b border-[color:var(--ec-line)] bg-[color:var(--ec-ink)] px-3 py-2">
                      <span className="size-2 rounded-full bg-[#ff5f56]" />
                      <span className="size-2 rounded-full bg-[#ffbd2e]" />
                      <span className="size-2 rounded-full bg-[#27c93f]" />
                      <span className="ec-mono ml-2 truncate text-[10px] text-[color:var(--ec-bone-faint)]">
                        {origin}/conversations
                      </span>
                    </div>
                    <div className="flex h-40 flex-col items-center justify-center gap-2 bg-[color:var(--ec-ink-2)]">
                      <BrandMark size={26} />
                      <p className="text-xs text-[color:var(--ec-bone-dim)]">
                        Your app runs the agent here
                      </p>
                    </div>
                  </div>
                </div>
                <div className="ec-card p-5">
                  <div className="flex items-center gap-2">
                    <Plug className="size-4 text-[color:var(--ec-bone-dim)]" />
                    <p className="text-sm font-medium">No per-action prompts</p>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    A run does not stop for approval on every file. It works to
                    the end and writes a log you can read afterwards: commands,
                    edits, checks and failures.
                  </p>
                  <Link
                    to="/system-check"
                    className="ec-mono mt-3 inline-block text-[11px] uppercase tracking-[0.12em] text-[color:var(--ec-acid)] hover:underline"
                  >
                    Open the run check →
                  </Link>
                </div>
              </aside>
            </div>
          ) : null}

          {tab === "source" ? <SourcePanel /> : null}

          {tab === "agents" ? <AgentsPanel /> : null}

          {tab === "schedule" ? (
            <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
              <section className="ec-panel p-6">
                <h2 className="text-base font-semibold">
                  It works when you close the tab
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[color:var(--ec-bone-dim)]">
                  An Automation is a saved task with a trigger. The scheduler
                  starts it on time, on a webhook, or on a new issue. Each run
                  keeps its own history and log.
                </p>
                <ol className="mt-5 flex flex-col gap-4">
                  {[
                    [
                      "Pick the repository",
                      "The same connected repo the chat uses.",
                    ],
                    ["Write the task once", "A prompt that is safe to repeat."],
                    [
                      "Choose the trigger",
                      "Hourly, nightly, on a schedule, or a webhook.",
                    ],
                    [
                      "Read the run log",
                      "What changed, what passed, what is still open.",
                    ],
                  ].map(([title, body], index) => (
                    <li key={title} className="flex gap-4">
                      <span className="ec-mono mt-0.5 text-[11px] text-[color:var(--ec-acid)]">
                        0{index + 1}
                      </span>
                      <div>
                        <p className="text-sm font-medium">{title}</p>
                        <p className="mt-0.5 text-[13px] text-[color:var(--ec-bone-dim)]">
                          {body}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
                <Link
                  to="/automations"
                  className="ec-button ec-button-primary mt-6 h-10"
                >
                  Set up a schedule <ExternalLink className="size-3.5" />
                </Link>
              </section>

              <aside className="flex flex-col gap-4">
                <div className="ec-card p-5">
                  <p className="ec-label">Refresh rate</p>
                  <p className="ec-display mt-2 text-4xl text-[color:var(--ec-acid)]">
                    24 / 7
                  </p>
                  <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    Runs continue while this tab is closed. They need the server
                    to stay up; that is the one dependency.
                  </p>
                </div>
                <div className="ec-card p-5">
                  <p className="ec-label">Report, not permission</p>
                  <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    Each finished run posts a summary. If the app is connected
                    to Slack or Linear, the summary lands there too.
                  </p>
                </div>
              </aside>
            </div>
          ) : null}

          {tab === "apps" ? (
            <div>
              <div className="grid gap-4 sm:grid-cols-2">
                {APPS.map((app) => (
                  <Link key={app.name} to={app.href} className="ec-card p-5">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold">{app.name}</p>
                      <ExternalLink className="size-3.5 text-[color:var(--ec-bone-faint)]" />
                    </div>
                    <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                      {app.detail}
                    </p>
                    <span className="ec-chip mt-4">connector</span>
                  </Link>
                ))}
              </div>
              <div className="ec-panel mt-6 p-6">
                <h2 className="text-base font-semibold">Bring your own</h2>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--ec-bone-dim)]">
                  Any service with an API can be an MCP connector. Add a command
                  or a URL on the connectors page; the agent gets the tools it
                  exposes.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    to="/mcp?add=1"
                    className="ec-button ec-button-primary h-10"
                  >
                    Add a connector
                  </Link>
                  <Link to="/skills?add=1" className="ec-button h-10">
                    Add a skill
                  </Link>
                  <Link to="/agents" className="ec-button h-10">
                    Agent swarm
                  </Link>
                  <Link to="/providers" className="ec-button h-10">
                    Provider keys
                  </Link>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <footer className="ec-mono mt-12 flex items-center justify-between border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <span>{BRAND.name}</span>
          <span>One agent, many surfaces</span>
        </footer>
      </div>
    </div>
  );
}
