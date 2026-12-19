import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  Bot,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  ExternalLink,
  FileCode2,
  Loader2,
  Plug,
  Puzzle,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { FoundationCredit } from "#/components/shared/brand/attribution";
import { EvercodeConnectorTools } from "#/components/features/mcp-page/evercode-connector-tools";
import { useSettings } from "#/hooks/query/use-settings";
import { parseMcpConfig } from "#/utils/mcp-config";
import { flattenMcpConfig } from "#/utils/mcp-installed-servers";
import {
  addMcpServer,
  deleteSkill,
  getControlPlaneState,
  removeMcpServer,
  uploadSkill,
  type AiAgentConnector,
  type ControlPlaneState,
  type SkillRecord,
} from "#/utils/control-plane";
import { BRAND } from "#/utils/brand";
import "#/styles/brand.css";

type Tab = "connectors" | "skills";

interface InstallResult {
  ok: boolean;
  working?: boolean;
  tools?: string[];
  error?: string | null;
}

const HOW_TO_SNIPPETS: {
  id: string;
  title: string;
  note: string;
  code: string;
}[] = [
  {
    id: "claude-built-in",
    title: "Claude Code (built in)",
    note: "Claude Code can act as an MCP server itself. Needs the claude CLI installed and signed in on this server.",
    code: JSON.stringify(
      {
        mcpServers: {
          claude_code: { command: "claude", args: ["mcp", "serve"] },
        },
      },
      null,
      2,
    ),
  },
  {
    id: "codex-wrapper",
    title: "Codex through a wrapper",
    note: "OpenAI removed the built-in codex mcp-server. The mcp-agents wrapper runs the codex CLI as an MCP tool.",
    code: JSON.stringify(
      {
        mcpServers: {
          codex: {
            command: "npx",
            args: ["-y", "mcp-agents", "--provider", "codex"],
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: "claude-wrapper",
    title: "Claude Code through a wrapper",
    note: "Same wrapper, Claude provider. Use this when the direct command needs extra flags.",
    code: JSON.stringify(
      {
        mcpServers: {
          claude_code: {
            command: "npx",
            args: ["-y", "mcp-agents", "--provider", "claude"],
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: "stdio-to-url",
    title: "Give a tool a URL with a wrapper",
    note: "A tool that only speaks stdio can be reached over HTTP. Start the wrapper on a port, then add the URL it prints as an http or sse connector.",
    code: `# 1. Wrap the stdio tool in an HTTP server\nnpx -y supergateway --stdio "npx -y codex-mcp-bridge" --port 8000\n\n# 2. Add the URL below as a connector (http or sse)\n{\n  "mcpServers": {\n    "codex_remote": { "url": "http://127.0.0.1:8000/sse" }\n  }\n}`,
  },
  {
    id: "remote-url",
    title: "Add any hosted MCP by URL",
    note: "If the service already publishes an MCP endpoint, paste its URL. Add headers when it needs a token.",
    code: JSON.stringify(
      {
        mcpServers: {
          hosted_tool: {
            url: "https://your-host.example/mcp",
            headers: { Authorization: "Bearer YOUR_TOKEN" },
          },
        },
      },
      null,
      2,
    ),
  },
];

function CopyButton({ value, testId }: { value: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        } catch {
          setCopied(false);
        }
      }}
      className="ec-button h-7 px-2 text-[10.5px]"
    >
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      {copied ? "copied" : "copy"}
    </button>
  );
}

function parseJsonObject(
  raw: string,
  label: string,
): Record<string, unknown> | undefined {
  if (!raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error(
      `${label} must be a JSON object, for example {"TOKEN": "abc"}.`,
    );
  }
}

export default function LibraryPage() {
  const [tab, setTab] = useState<Tab>("connectors");
  const [state, setState] = useState<ControlPlaneState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Custom connector form
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"stdio" | "http" | "sse">("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [envText, setEnvText] = useState("");
  const [connectorBusy, setConnectorBusy] = useState<string | null>(null);
  const [connectorNote, setConnectorNote] = useState<string | null>(null);
  const [connectorResult, setConnectorResult] = useState<InstallResult | null>(
    null,
  );

  // Skills
  const [skillName, setSkillName] = useState("");
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillNote, setSkillNote] = useState<string | null>(null);
  const skillInput = useRef<HTMLInputElement>(null);

  const { data: settings } = useSettings();
  const mcpConfig =
    settings?.mcp_config ??
    parseMcpConfig(settings?.agent_settings?.mcp_config);
  const allServers = flattenMcpConfig(mcpConfig);

  const refresh = useCallback(async () => {
    try {
      setState(await getControlPlaneState());
      setLoadError(null);
    } catch (cause) {
      setLoadError(
        cause instanceof Error ? cause.message : "Could not reach the server.",
      );
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const connectorCatalog = state?.aiAgentConnectors ?? [];
  const uploadedConnectors = state?.connectors ?? [];

  const installAgentConnector = async (entry: AiAgentConnector) => {
    setConnectorBusy(entry.key);
    setConnectorNote(null);
    setConnectorResult(null);
    try {
      const response = await addMcpServer(entry.key, entry.server);
      const result = response.installed[0];
      setConnectorResult(result ?? null);
      setConnectorNote(
        result?.ok
          ? result.working
            ? `${entry.label} installed and answered with ${result.tools?.length ?? 0} tool(s).`
            : `${entry.label} was saved, but the handshake failed: ${result.error ?? "no answer"}. Is the ${entry.binary} command installed and signed in on this server?`
          : `${entry.label} was not installed: ${result?.error ?? "unknown error"}.`,
      );
      await refresh();
    } catch (cause) {
      setConnectorNote(
        cause instanceof Error
          ? cause.message
          : "The connector was not installed.",
      );
    } finally {
      setConnectorBusy(null);
    }
  };

  const addCustomConnector = async () => {
    setConnectorNote(null);
    setConnectorResult(null);
    let server: Record<string, unknown>;
    try {
      if (transport === "stdio") {
        if (!command.trim())
          throw new Error("Write the command to start the connector.");
        const args = argsText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const env = parseJsonObject(envText, "Environment");
        server = {
          transport: "stdio",
          command: command.trim(),
          ...(args.length ? { args } : {}),
          ...(env ? { env } : {}),
        };
      } else {
        if (!/^https?:\/\//i.test(url.trim())) {
          throw new Error(
            "Write the full URL, starting with http:// or https://.",
          );
        }
        const headers = parseJsonObject(headersText, "Headers");
        server = {
          transport,
          url: url.trim(),
          ...(headers ? { headers } : {}),
        };
      }
      const cleanName = name.trim() || `${transport}_connector`;
      setConnectorBusy("custom");
      const response = await addMcpServer(cleanName, server);
      const result = response.installed[0];
      setConnectorResult(result ?? null);
      setConnectorNote(
        result?.ok
          ? result.working
            ? `${result.key} added and answered with ${result.tools?.length ?? 0} tool(s).`
            : `${result.key} was saved, but the test failed: ${result.error ?? "no answer"}.`
          : `${result.key ?? cleanName} was not added: ${result?.error ?? "unknown error"}.`,
      );
      if (result?.ok) {
        setName("");
        setCommand("");
        setArgsText("");
        setUrl("");
        setHeadersText("");
        setEnvText("");
      }
      await refresh();
    } catch (cause) {
      setConnectorNote(
        cause instanceof Error ? cause.message : "The connector was not added.",
      );
    } finally {
      setConnectorBusy(null);
    }
  };

  const removeConnector = async (key: string) => {
    setConnectorBusy(key);
    try {
      await removeMcpServer(key);
      await refresh();
    } catch (cause) {
      setConnectorNote(
        cause instanceof Error
          ? cause.message
          : "Could not remove the connector.",
      );
    } finally {
      setConnectorBusy(null);
    }
  };

  const handleSkillFile = async (file: File) => {
    setSkillBusy(true);
    setSkillNote(null);
    try {
      const content = await file.text();
      const skillSlug =
        skillName.trim() ||
        file.name
          .replace(/\.(md|markdown|txt|json)$/i, "")
          .replace(/\s+/g, "-");
      const result = await uploadSkill({
        name: skillSlug,
        filename: file.name,
        content,
      });
      setSkillNote(
        `Installed ${result.skill.name}. ${
          result.skill.agentSeesSkill
            ? "The agent server lists it now."
            : "The agent server reads the skill folder on its next run."
        }`,
      );
      setSkillName("");
      await refresh();
    } catch (cause) {
      setSkillNote(
        cause instanceof Error ? cause.message : "The skill was not saved.",
      );
    } finally {
      setSkillBusy(false);
    }
  };

  const removeSkill = async (skill: SkillRecord) => {
    try {
      await deleteSkill(skill.name);
      await refresh();
    } catch (cause) {
      setSkillNote(
        cause instanceof Error ? cause.message : "Could not remove the skill.",
      );
    }
  };

  return (
    <div className="ec-surface custom-scrollbar-always relative h-full overflow-y-auto">
      <div
        className="ec-grid pointer-events-none absolute inset-0"
        aria-hidden="true"
      />
      <div className="ec-page relative mx-auto max-w-6xl px-6 py-10 lg:px-10">
        <header className="ec-reveal flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark size={30} />
            <div>
              <p className="ec-label">MCP &amp; Skills</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Connectors, plugins and skills
              </h1>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/mcp" className="ec-button h-9 px-3 text-xs">
              Full MCP settings
            </Link>
            <Link to="/skills" className="ec-button h-9 px-3 text-xs">
              Full skills page
            </Link>
          </div>
        </header>

        {loadError ? (
          <p
            role="alert"
            className="relative mt-6 rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-4 py-3 text-sm text-[#ffb4ae]"
          >
            {loadError}
          </p>
        ) : null}

        <div className="ec-tabs ec-tabs-scroll relative mt-8 flex gap-1 overflow-x-auto border-b border-[color:var(--ec-line)]">
          {(
            [
              ["connectors", "MCP connectors & plugins", Plug],
              ["skills", "Skills", Puzzle],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              data-testid={`library-tab-${value}`}
              className={`ec-tab -mb-px flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm ${
                tab === value ? "ec-tab-active" : ""
              }`}
            >
              <Icon className="size-3.5" />
              {label}
              <span className="ec-chip ml-1 !px-1.5 !py-0.5 text-[10px]">
                {value === "connectors"
                  ? allServers.length
                  : (state?.skills.length ?? 0)}
              </span>
            </button>
          ))}
        </div>

        {tab === "connectors" ? (
          <div className="ec-stagger relative mt-8 grid gap-6 lg:grid-cols-[1fr_1.05fr]">
            {/* Custom connector */}
            <section className="ec-panel ec-tick p-6">
              <div className="flex items-center gap-2">
                <Plug className="size-4 text-[color:var(--ec-acid)]" />
                <h2 className="text-base font-semibold">
                  Add a custom connector
                </h2>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                Any MCP server works: a local command (stdio) or a URL (http /
                sse). The server installs it, runs a real handshake, and keeps a
                sealed copy so it comes back after a restart.
              </p>

              <div className="mt-5 flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Connector name</span>
                  <input
                    className="ec-input"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="my_tool"
                    spellCheck={false}
                    data-testid="custom-connector-name"
                  />
                </label>

                <div className="flex gap-2">
                  {(["stdio", "http", "sse"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setTransport(option)}
                      className={`ec-button h-8 flex-1 px-2 text-[11px] uppercase ${
                        transport === option ? "ec-button-primary" : ""
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>

                {transport === "stdio" ? (
                  <>
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">Command</span>
                      <input
                        className="ec-input ec-mono text-[12.5px]"
                        value={command}
                        onChange={(event) => setCommand(event.target.value)}
                        placeholder="npx"
                        spellCheck={false}
                        data-testid="custom-connector-command"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">Arguments (one per line)</span>
                      <textarea
                        className="ec-input ec-mono h-20 resize-none py-2 text-[12.5px]"
                        value={argsText}
                        onChange={(event) => setArgsText(event.target.value)}
                        placeholder={
                          "-y\n@modelcontextprotocol/server-everything"
                        }
                        spellCheck={false}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">
                        Environment JSON (optional)
                      </span>
                      <input
                        className="ec-input ec-mono text-[12.5px]"
                        value={envText}
                        onChange={(event) => setEnvText(event.target.value)}
                        placeholder='{"API_KEY": "..."}'
                        spellCheck={false}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">URL</span>
                      <input
                        className="ec-input ec-mono text-[12.5px]"
                        value={url}
                        onChange={(event) => setUrl(event.target.value)}
                        placeholder="https://your-host.example/mcp"
                        spellCheck={false}
                        data-testid="custom-connector-url"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">Headers JSON (optional)</span>
                      <input
                        className="ec-input ec-mono text-[12.5px]"
                        value={headersText}
                        onChange={(event) => setHeadersText(event.target.value)}
                        placeholder='{"Authorization": "Bearer ..."}'
                        spellCheck={false}
                      />
                    </label>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => void addCustomConnector()}
                  disabled={connectorBusy !== null}
                  className="ec-button ec-button-primary mt-1 self-start"
                  data-testid="custom-connector-add"
                >
                  {connectorBusy === "custom" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Plug className="size-4" />
                  )}
                  Add and test
                </button>

                {connectorNote ? (
                  <div
                    className="ec-pop rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[12.5px] text-[color:var(--ec-bone-dim)]"
                    data-testid="connector-result"
                  >
                    <div className="flex items-start gap-2">
                      {connectorResult?.ok && connectorResult.working ? (
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[color:var(--ec-ok)]" />
                      ) : (
                        <CircleAlert
                          className={`mt-0.5 size-3.5 shrink-0 ${
                            connectorResult?.ok
                              ? "text-[color:var(--ec-warn)]"
                              : "text-[color:var(--ec-bad)]"
                          }`}
                        />
                      )}
                      <span className="break-words">{connectorNote}</span>
                    </div>
                    {connectorResult?.tools?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {connectorResult.tools.slice(0, 12).map((tool) => (
                          <span key={tool} className="ec-chip">
                            {tool}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="ec-hairline my-6" />

              <EvercodeConnectorTools servers={allServers} />

              {uploadedConnectors.length ? (
                <div className="mt-5">
                  <p className="ec-label">
                    Kept on this server ({uploadedConnectors.length})
                  </p>
                  <ul className="mt-2 flex flex-col gap-2">
                    {uploadedConnectors.map((key) => (
                      <li
                        key={key}
                        className="flex items-center gap-2 rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2"
                      >
                        <span className="ec-mono min-w-0 flex-1 truncate text-[12.5px]">
                          {key}
                        </span>
                        <button
                          type="button"
                          onClick={() => void removeConnector(key)}
                          disabled={connectorBusy === key}
                          className="ec-button h-7 px-2 text-[10.5px]"
                          aria-label={`Remove ${key}`}
                        >
                          {connectorBusy === key ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Trash2 className="size-3" />
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>

            {/* AI agents and guide */}
            <section className="flex flex-col gap-4">
              <div className="ec-card p-5">
                <div className="flex items-center gap-2">
                  <Bot className="size-4 text-[color:var(--ec-acid)]" />
                  <h2 className="text-base font-semibold">
                    AI coding agents as MCP tools
                  </h2>
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  Add Claude Code, Codex or another coding agent. This agent can
                  then hand a task to it as a tool and use its answer. Each
                  button installs a real MCP command and tests the handshake.
                  The tool needs that agent CLI installed and signed in on this
                  server.
                </p>

                <ul className="mt-4 flex flex-col gap-2">
                  {connectorCatalog.map((entry) => (
                    <li
                      key={entry.id}
                      className="rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[13px] font-medium">{entry.label}</p>
                        <span className="ec-chip ml-auto">{entry.binary}</span>
                        <button
                          type="button"
                          onClick={() => void installAgentConnector(entry)}
                          disabled={connectorBusy !== null}
                          className="ec-button ec-button-primary h-8 px-2.5 text-[11px]"
                          data-testid={`agent-connector-${entry.id}`}
                        >
                          {connectorBusy === entry.key ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Plug className="size-3" />
                          )}
                          Add
                        </button>
                      </div>
                      <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                        {entry.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="ec-card p-5">
                <div className="flex items-center gap-2">
                  <FileCode2 className="size-4 text-[color:var(--ec-bone-dim)]" />
                  <h2 className="text-sm font-semibold">
                    How to add any agent or tool
                  </h2>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  Every MCP connector is a command or a URL. Copy a block below
                  into a file and upload it above, or type the same values in
                  the custom form. A wrapper turns an agent CLI into an MCP
                  server; a second wrapper can give it a URL.
                </p>

                <div className="mt-4 flex flex-col gap-4">
                  {HOW_TO_SNIPPETS.map((snippet) => (
                    <div key={snippet.id}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[12.5px] font-medium">
                          {snippet.title}
                        </p>
                        <CopyButton
                          value={snippet.code}
                          testId={`copy-${snippet.id}`}
                        />
                      </div>
                      <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                        {snippet.note}
                      </p>
                      <pre className="ec-mono mt-2 overflow-x-auto rounded-lg border border-[color:var(--ec-line)] bg-black/40 p-3 text-[11px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                        {snippet.code}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        ) : null}

        {tab === "skills" ? (
          <div className="ec-stagger relative mt-8 grid gap-6 lg:grid-cols-[1fr_1fr]">
            <section className="ec-panel ec-tick p-6">
              <div className="flex items-center gap-2">
                <Upload className="size-4 text-[color:var(--ec-acid)]" />
                <h2 className="text-base font-semibold">Add a skill</h2>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                A skill is a Markdown file that tells the agent how to do a
                task. The server adds front matter when it is missing, writes
                the file into the folder the Agent Server reads, and asks the
                server to confirm it sees the skill.
              </p>

              <label className="mt-5 flex flex-col gap-1.5">
                <span className="ec-label">Skill name (optional)</span>
                <input
                  className="ec-input"
                  value={skillName}
                  onChange={(event) => setSkillName(event.target.value)}
                  placeholder="release-notes"
                  data-testid="library-skill-name"
                />
              </label>

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => skillInput.current?.click()}
                  disabled={skillBusy}
                  className="ec-button ec-button-primary h-9 px-3 text-xs"
                  data-testid="library-skill-upload"
                >
                  {skillBusy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Upload className="size-3.5" />
                  )}
                  Upload SKILL.md
                </button>
                <Link to="/skills?add=1" className="ec-button h-9 px-3 text-xs">
                  Add from the skills hub <ExternalLink className="size-3" />
                </Link>
              </div>
              <input
                ref={skillInput}
                type="file"
                accept=".md,.markdown,.txt,.json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleSkillFile(file);
                  event.target.value = "";
                }}
              />

              {skillNote ? (
                <p
                  className="ec-pop mt-3 break-words rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[12px] text-[color:var(--ec-bone-dim)]"
                  data-testid="library-skill-note"
                >
                  {skillNote}
                </p>
              ) : null}

              <div className="ec-hairline my-6" />
              <p className="ec-label">Skill folders the agent reads</p>
              <ul className="ec-mono mt-2 flex flex-col gap-1 text-[11px] text-[color:var(--ec-bone-dim)]">
                {(state?.paths.skillLoadDirs ?? []).map((dir) => (
                  <li key={dir} className="break-all">
                    {dir}
                  </li>
                ))}
              </ul>
            </section>

            <section className="ec-card p-5">
              <div className="flex items-center gap-2">
                <Puzzle className="size-4 text-[color:var(--ec-bone-dim)]" />
                <p className="text-sm font-semibold">Uploaded skills</p>
                <span className="ec-chip ml-auto">
                  {state?.skills.length ?? 0}
                </span>
              </div>
              {state?.skills.length ? (
                <ul className="mt-3 flex flex-col gap-2">
                  {state.skills.map((skill) => (
                    <li
                      key={skill.name}
                      className="flex items-center gap-2 rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2"
                      data-testid={`skill-row-${skill.name}`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px]">{skill.name}</p>
                        <p className="ec-mono truncate text-[10px] text-[color:var(--ec-bone-faint)]">
                          {skill.filename} · {skill.bytes} bytes ·{" "}
                          {skill.installedDirs?.length ?? 0} folder
                          {(skill.installedDirs?.length ?? 0) === 1 ? "" : "s"}
                          {skill.agentSeesSkill
                            ? " · live in the agent server"
                            : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeSkill(skill)}
                        className="ec-button h-7 px-2 text-[10.5px]"
                        aria-label={`Remove ${skill.name}`}
                      >
                        <X className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-[13px] text-[color:var(--ec-bone-dim)]">
                  No skill uploaded yet. Upload one on the left. It stays on the
                  server after the app is closed.
                </p>
              )}
              <p className="mt-4 text-[12px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                Skills from the built-in catalog are managed on the{" "}
                <Link
                  to="/skills"
                  className="text-[color:var(--ec-acid)] hover:underline"
                >
                  full skills page
                </Link>
                .
              </p>
            </section>
          </div>
        ) : null}

        <FoundationCredit compact className="relative mt-10" />

        <footer className="ec-mono mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <span>{BRAND.name}</span>
          <span className="flex gap-4">
            <Link to="/agents" className="hover:text-[color:var(--ec-bone)]">
              Agent swarm →
            </Link>
            <Link to="/providers" className="hover:text-[color:var(--ec-bone)]">
              Providers →
            </Link>
          </span>
        </footer>
      </div>
    </div>
  );
}
