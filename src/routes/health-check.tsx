import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, CircleAlert, RefreshCw, XCircle } from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { getSession } from "#/utils/local-vault";
import { getSignInAvailability } from "#/utils/control-plane";
import { useLlmConfigured } from "#/hooks/use-llm-configured";
import { useRefreshChatModel } from "#/hooks/use-refresh-chat-model";
import "#/styles/brand.css";

type CheckStatus = "pass" | "warn" | "fail" | "running";

interface CheckResult {
  id: string;
  label: string;
  detail: string;
  status: CheckStatus;
  group: "app" | "server" | "storage";
}

const STATUS_ICON = {
  pass: <CheckCircle2 className="size-4 text-[color:var(--ec-ok)]" />,
  warn: <CircleAlert className="size-4 text-[color:var(--ec-warn)]" />,
  fail: <XCircle className="size-4 text-[color:var(--ec-bad)]" />,
  running: (
    <RefreshCw className="size-4 animate-spin text-[color:var(--ec-bone-faint)]" />
  ),
} as const;

const STATUS_LABEL = {
  pass: "ok",
  warn: "check",
  fail: "failed",
  running: "running",
} as const;

async function probeServer(): Promise<{
  ok: boolean;
  detail: string;
  info: Record<string, unknown> | null;
}> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch("/server_info", {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        detail: `Agent server answered ${response.status}.`,
        info: null,
      };
    }
    const info = (await response.json()) as Record<string, unknown>;
    const version = typeof info.version === "string" ? info.version : "unknown";
    return { ok: true, detail: `Agent server ${version}`, info };
  } catch (cause) {
    return {
      ok: false,
      detail:
        cause instanceof Error && cause.name === "AbortError"
          ? "The agent server did not answer within 8 seconds."
          : "The agent server is not reachable from this page.",
      info: null,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export default function HealthCheckPage() {
  const [results, setResults] = useState<CheckResult[]>([]);
  const [rawInfo, setRawInfo] = useState<Record<string, unknown> | null>(null);
  const [running, setRunning] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const model = useLlmConfigured();
  const refreshChatModel = useRefreshChatModel();

  const run = useCallback(async () => {
    setRunning(true);
    setResults([]);
    void refreshChatModel();

    // A check with the same id replaces the one before it.
    const push = (result: CheckResult) =>
      setResults((before) => [
        ...before.filter(({ id }) => id !== result.id),
        result,
      ]);

    // Browser storage: the session of this visitor lives here.
    let storageOk = true;
    try {
      window.localStorage.setItem("evercode.probe", "1");
      window.localStorage.removeItem("evercode.probe");
    } catch {
      storageOk = false;
    }
    push({
      id: "storage",
      group: "storage",
      label: "Browser storage",
      detail: storageOk
        ? "localStorage is writable."
        : "Private mode or a full quota blocks storage.",
      status: storageOk ? "pass" : "fail",
    });

    const cryptoOk = typeof window.crypto?.subtle?.encrypt === "function";
    push({
      id: "crypto",
      group: "storage",
      label: "Key encryption",
      detail: cryptoOk
        ? "AES-GCM and PBKDF2 are available."
        : "This browser cannot encrypt keys. Use a current browser over HTTPS.",
      status: cryptoOk ? "pass" : "fail",
    });

    const session = getSession();
    push({
      id: "session",
      group: "app",
      label: "Signed-in session",
      detail: session
        ? `${session.name} · ${session.provider} · expires ${new Date(
            session.expiresAt,
          ).toLocaleDateString()}`
        : "No session. The gate sends new visits to the login page.",
      status: session ? "pass" : "warn",
    });

    const signIn = await getSignInAvailability().catch(() => null);
    for (const [id, label] of [
      ["google", "Google sign-in"],
      ["apple", "Apple sign-in"],
    ] as const) {
      const isOn = signIn?.[id] === true;
      push({
        id,
        group: "app",
        label,
        detail: isOn
          ? "Set up on this server."
          : signIn
            ? "Not set up. docs/SELF_HOSTING.md shows how to turn it on."
            : "The server did not say whether it is set up.",
        status: isOn ? "pass" : "warn",
      });
    }

    push({
      id: "server",
      group: "server",
      label: "Agent server",
      detail: "Contacting /server_info…",
      status: "running",
    });

    const server = await probeServer();
    setRawInfo(server.info);
    push({
      id: "server",
      group: "server",
      label: "Agent server",
      detail: server.detail,
      status: server.ok ? "pass" : "fail",
    });

    const proxyOk = server.ok;
    push({
      id: "api",
      group: "server",
      label: "API proxy",
      detail: proxyOk
        ? "This page reaches the agent server through the same origin."
        : "The app cannot reach its backend.",
      status: proxyOk ? "pass" : "fail",
    });

    setCheckedAt(new Date().toLocaleTimeString());
    setRunning(false);
  }, [refreshChatModel]);

  useEffect(() => {
    void run();
  }, [run]);

  let modelStatus: CheckStatus = model.isConfigured ? "pass" : "fail";
  let modelDetail = model.isConfigured
    ? "A model is set up. Chat can run."
    : "No model yet, so no chat can run. Add a key or use the free model on the Providers page.";
  if (model.isLoading) {
    modelStatus = "running";
    modelDetail = "Reading the model settings…";
  }
  // The same source as the home page, so both always say the same.
  const checks: CheckResult[] = [
    ...results,
    {
      id: "llm",
      group: "server",
      label: "Model",
      detail: modelDetail,
      status: modelStatus,
    },
  ];
  const failures = checks.filter((item) => item.status === "fail").length;
  const warnings = checks.filter((item) => item.status === "warn").length;
  const passes = checks.filter((item) => item.status === "pass").length;
  const verdict = running
    ? "running"
    : failures > 0
      ? "action needed"
      : warnings > 0
        ? "usable, with notes"
        : "all clear";

  return (
    <div className="ec-surface custom-scrollbar-always h-full overflow-y-auto">
      <div className="ec-page relative mx-auto max-w-4xl px-6 py-10 lg:px-10">
        <div
          className="ec-grid pointer-events-none absolute inset-0"
          aria-hidden="true"
        />

        <header className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark size={30} />
            <div>
              <p className="ec-label">System check</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Is everything working?
              </h1>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void run()}
            disabled={running}
            className="ec-button h-9 px-3 text-xs"
            data-testid="health-rerun"
          >
            <RefreshCw
              className={`size-3.5 ${running ? "animate-spin" : ""}`}
            />
            Run again
          </button>
        </header>

        <section className="ec-panel ec-tick relative mt-8 p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="ec-label">Verdict</p>
              <p className="ec-display mt-1 text-4xl capitalize">{verdict}</p>
              <p className="ec-mono mt-2 text-[11px] text-[color:var(--ec-bone-faint)]">
                {checkedAt ? `checked ${checkedAt}` : "checking…"}
              </p>
            </div>
            <div className="flex gap-2">
              <span className="ec-chip">
                <span className="size-1.5 rounded-full bg-[color:var(--ec-ok)]" />
                {passes} ok
              </span>
              <span className="ec-chip">
                <span className="size-1.5 rounded-full bg-[color:var(--ec-warn)]" />
                {warnings} check
              </span>
              <span className="ec-chip">
                <span className="size-1.5 rounded-full bg-[color:var(--ec-bad)]" />
                {failures} failed
              </span>
            </div>
          </div>
        </section>

        <div className="mt-6 grid gap-3">
          {checks.map((result) => (
            <div
              key={result.id}
              data-testid={`health-${result.id}`}
              className="flex items-start gap-3 rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] px-4 py-3.5"
            >
              <span className="mt-0.5">{STATUS_ICON[result.status]}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{result.label}</p>
                  <span className="ec-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
                    {STATUS_LABEL[result.status]}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  {result.detail}
                </p>
              </div>
            </div>
          ))}
        </div>

        {rawInfo ? (
          <section className="mt-8">
            <p className="ec-label">Server reply</p>
            <pre className="ec-mono mt-2 max-h-72 overflow-auto rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-ink)] p-4 text-[11px] leading-relaxed text-[color:var(--ec-bone-dim)]">
              {JSON.stringify(rawInfo, null, 2)}
            </pre>
          </section>
        ) : null}

        <div className="mt-8 flex flex-wrap gap-2">
          <Link to="/providers" className="ec-button h-10">
            Providers
          </Link>
          <Link to="/settings/llm" className="ec-button h-10">
            Model settings
          </Link>
          <Link to="/settings/secrets" className="ec-button h-10">
            Secrets
          </Link>
          <Link to="/mcp" className="ec-button h-10">
            Connectors
          </Link>
        </div>

        <p className="ec-mono mt-10 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          This page only reads. It sends no work and changes no setting.
        </p>
      </div>
    </div>
  );
}
