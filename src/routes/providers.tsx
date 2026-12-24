import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  CheckCircle2,
  CircleAlert,
  Cpu,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { useFreeModel } from "#/hooks/use-free-model";
import { useRefreshChatModel } from "#/hooks/use-refresh-chat-model";
import { BRAND } from "#/utils/brand";
import {
  addProviderKey,
  deleteProviderKey,
  getControlPlaneState,
  routeModels,
  testProviderKey,
  type ControlPlaneState,
  type ProviderCatalogEntry,
} from "#/utils/control-plane";
import "#/styles/brand.css";

interface RouteAttempt {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export default function ProvidersPage() {
  const refreshChatModel = useRefreshChatModel();
  const freeModel = useFreeModel();
  const [state, setState] = useState<ControlPlaneState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [provider, setProvider] = useState("openai");
  const [label, setLabel] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);

  const [routing, setRouting] = useState(false);
  const [attempts, setAttempts] = useState<RouteAttempt[] | null>(null);
  const [routeNote, setRouteNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await getControlPlaneState());
      setError(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not read the vault.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Also when the free model is ready: its key is in the list then.
  const freeModelState = freeModel.status?.state;
  useEffect(() => {
    void refresh();
  }, [refresh, freeModelState]);

  const catalog: ProviderCatalogEntry[] = state?.providerCatalog ?? [];
  const selected = catalog.find((entry) => entry.id === provider);
  const isCustom = provider === "custom";

  const saveKey = async () => {
    setSaving(true);
    setSaveNote(null);
    try {
      const result = await addProviderKey({
        provider,
        apiKey,
        label: label || undefined,
        model: model || undefined,
        baseUrl: baseUrl || undefined,
      });
      setApiKey("");
      setLabel("");
      setModel("");
      setBaseUrl("");
      setSaveNote(
        result.applied
          ? `${result.health.detail} Chats use it now.`
          : result.health.detail,
      );
      await Promise.all([refresh(), refreshChatModel()]);
    } catch (cause) {
      setSaveNote(
        cause instanceof Error ? cause.message : "The key was not saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  const runTest = async (id: string) => {
    setBusyId(id);
    try {
      const result = await testProviderKey(id);
      setAttempts(null);
      setRouteNote(result.health.detail);
      await refresh();
    } catch (cause) {
      setRouteNote(cause instanceof Error ? cause.message : "The test failed.");
    } finally {
      setBusyId(null);
    }
  };

  const removeKey = async (id: string) => {
    setBusyId(id);
    try {
      await deleteProviderKey(id);
      await Promise.all([refresh(), refreshChatModel()]);
    } finally {
      setBusyId(null);
    }
  };

  const pickModel = async () => {
    setRouting(true);
    setRouteNote(null);
    try {
      const result = await routeModels();
      setAttempts(result.attempts);
      if (!result.ok) {
        setRouteNote(result.error ?? "No key answered.");
      } else if (result.applied) {
        setRouteNote(`${result.provider?.label} is active · ${result.model}`);
      } else {
        setRouteNote(
          `${result.provider?.label} answered, but chats still use the previous model: ${result.applyError}`,
        );
      }
      await Promise.all([refresh(), refreshChatModel()]);
    } catch (cause) {
      setRouteNote(cause instanceof Error ? cause.message : "Routing failed.");
    } finally {
      setRouting(false);
    }
  };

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
              <p className="ec-label">Providers</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Keys and model routing
              </h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {state?.account ? (
              <span className="ec-chip" data-testid="providers-account">
                <span className="size-1.5 rounded-full bg-[color:var(--ec-ok)]" />
                {state.account.email}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => void pickModel()}
              disabled={routing || !state?.providers.length}
              className="ec-button ec-button-primary h-9 px-3 text-xs"
              data-testid="providers-route"
            >
              {routing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Zap className="size-3.5" />
              )}
              Pick a working model
            </button>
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

        {freeModel.status ? (
          <section
            className="ec-card relative mt-8 flex flex-wrap items-center gap-4 p-5"
            data-testid="providers-free-model"
          >
            <div className="min-w-0 flex-1 basis-72">
              <h2 className="text-base font-semibold">
                No API key? Use the free model
              </h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                Qwen3.5 4B runs on this server, so nothing leaves it and nothing
                costs money. It is slower and less capable than a paid model. On
                a small server the first answer can take several minutes.
              </p>
              <p
                role="status"
                className="mt-2 break-words text-[12.5px] text-[color:var(--ec-bone)]"
              >
                {freeModel.status.reason}
                {freeModelState === "downloading"
                  ? `Downloading: ${freeModel.percent}%. You can leave this page.`
                  : null}
                {freeModelState === "starting" ? "Starting…" : null}
                {freeModelState === "ready"
                  ? "Installed. It starts together with this server."
                  : null}
                {freeModelState === "failed" ? freeModel.status.error : null}
              </p>
            </div>
            <button
              type="button"
              onClick={freeModel.install}
              disabled={!freeModel.status.available || freeModel.working}
              className="ec-button ec-button-primary"
              data-testid="providers-free-model-install"
            >
              {freeModel.working ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Cpu className="size-4" />
              )}
              {freeModel.downloadGigabytes && freeModelState !== "ready"
                ? `Use the free model (${freeModel.downloadGigabytes} GB)`
                : "Use the free model"}
            </button>
          </section>
        ) : null}

        <div className="relative mt-8 grid gap-6 lg:grid-cols-[1fr_1fr]">
          <section className="ec-panel ec-tick p-6">
            <div className="flex items-center gap-2">
              <Plus className="size-4 text-[color:var(--ec-acid)]" />
              <h2 className="text-base font-semibold">Add a key</h2>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
              The key is checked against the provider before it is stored, then
              sealed with AES-256-GCM in your account&apos;s own vault. The
              browser never gets it back, and no other account can read or
              overwrite it. The first working key becomes the model for every
              chat in this app, whoever sends it. &quot;Pick a working
              model&quot; changes that later. A localhost model server needs no
              real key.
            </p>

            <div className="mt-5 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="ec-label">Provider</span>
                <select
                  className="ec-input"
                  value={provider}
                  onChange={(event) => setProvider(event.target.value)}
                  data-testid="providers-select"
                >
                  {catalog.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="ec-label mr-1">
                  No key? Use a local server
                </span>
                {(
                  state?.localProviders ??
                  catalog.filter((entry) => entry.local)
                ).map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setProvider(entry.id);
                      setBaseUrl("");
                    }}
                    data-testid={`providers-local-${entry.id}`}
                    className={`ec-chip ${provider === entry.id ? "ec-chip-acid" : ""}`}
                  >
                    {entry.label.replace(" (localhost)", "")}
                  </button>
                ))}
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="ec-label">
                  {provider === "github"
                    ? "Personal access token"
                    : selected?.local
                      ? "API key (not needed for localhost)"
                      : "API key"}
                </span>
                <input
                  className="ec-input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={
                    provider === "github"
                      ? "ghp_… or github_pat_…"
                      : selected?.local
                        ? "Leave empty for a local server"
                        : "sk-…"
                  }
                  data-testid="providers-key"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Model (optional)</span>
                  <input
                    className="ec-input"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder={selected?.model || "provider default"}
                    spellCheck={false}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Name (optional)</span>
                  <input
                    className="ec-input"
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    placeholder={selected?.label || "Work key"}
                  />
                </label>
              </div>

              {isCustom || selected?.local ? (
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">
                    {selected?.local ? "Server URL" : "Base URL"}
                  </span>
                  <input
                    className="ec-input"
                    value={baseUrl}
                    onChange={(event) => setBaseUrl(event.target.value)}
                    placeholder={selected?.baseUrl || "https://your-host/v1"}
                    spellCheck={false}
                    data-testid="providers-base-url"
                  />
                </label>
              ) : null}

              {selected?.local ? (
                <p className="rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-xs leading-relaxed text-[color:var(--ec-bone-faint)]">
                  No API key needed. Run this local server on the machine that
                  runs the app, or point the URL at a tunnel. A localhost URL on
                  your laptop is not reachable from a remote server.
                </p>
              ) : null}

              <button
                type="button"
                onClick={() => void saveKey()}
                disabled={
                  saving || (apiKey.trim().length < 4 && !selected?.local)
                }
                className="ec-button ec-button-primary mt-1 self-start"
                data-testid="providers-save"
              >
                {saving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ShieldCheck className="size-4" />
                )}
                {selected?.local
                  ? "Check and add local server"
                  : "Check and save"}
              </button>

              {saveNote ? (
                <p className="rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[12.5px] text-[color:var(--ec-bone-dim)]">
                  {saveNote}
                </p>
              ) : null}
            </div>
          </section>

          <section className="flex flex-col gap-4">
            <div className="ec-card p-5">
              <div className="flex items-center gap-2">
                <Cpu className="size-4 text-[color:var(--ec-bone-dim)]" />
                <p className="text-sm font-semibold">Fallback order</p>
                <span
                  className={`ec-chip ml-auto ${state?.agent.llmKeySet ? "ec-chip-acid" : ""}`}
                >
                  {state?.agent.online
                    ? state.agent.llmKeySet
                      ? "agent has a model"
                      : "agent has no model"
                    : "agent offline"}
                </span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                “Pick a working model” probes the stored keys in order. The
                first one that answers is used for swarm and loop runs, and the
                app default is updated when the server accepts it. A key that
                fails is skipped, not used.
              </p>
              {routeNote ? (
                <p className="ec-mono mt-3 rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[11.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  {routeNote}
                </p>
              ) : null}
              {attempts?.length ? (
                <ul className="mt-3 flex flex-col gap-1.5">
                  {attempts.map((attempt) => (
                    <li
                      key={attempt.id}
                      className="flex items-start gap-2 text-[12.5px]"
                    >
                      {attempt.ok ? (
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[color:var(--ec-ok)]" />
                      ) : (
                        <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[color:var(--ec-bad)]" />
                      )}
                      <span className="min-w-0 break-words text-[color:var(--ec-bone-dim)]">
                        <span className="text-[color:var(--ec-bone)]">
                          {attempt.label}
                        </span>{" "}
                        · {attempt.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="ec-card p-5">
              <p className="ec-label">Where it is saved</p>
              <p className="ec-mono mt-2 break-all text-[11.5px] text-[color:var(--ec-bone-dim)]">
                {state?.paths.state ?? "~/.evercode"}
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                One private file per account, mode 0600, sealed with a key that
                only this account&apos;s vault can derive. Keys are not in the
                browser, not in the repo and not in a prompt. This account can
                add many keys; another account sees none of them.
              </p>
            </div>
          </section>
        </div>

        <section className="relative mt-8">
          <div className="flex items-center gap-2">
            <KeyRound className="size-4 text-[color:var(--ec-bone-dim)]" />
            <h2 className="text-base font-semibold">Stored keys</h2>
            <span className="ec-chip ml-1">{state?.providers.length ?? 0}</span>
          </div>

          {loading ? (
            <p className="mt-4 text-sm text-[color:var(--ec-bone-faint)]">
              Reading the vault…
            </p>
          ) : state?.providers.length ? (
            <div className="mt-4 grid gap-3">
              {state.providers.map((stored) => (
                <div
                  key={stored.id}
                  data-testid={`provider-row-${stored.id}`}
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] px-4 py-3"
                >
                  <span
                    className={`size-2 rounded-full ${
                      stored.health.ok
                        ? "bg-[color:var(--ec-ok)]"
                        : "bg-[color:var(--ec-bad)]"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {stored.label}{" "}
                      <span className="ec-mono text-[11px] text-[color:var(--ec-bone-faint)]">
                        {stored.hint}
                      </span>
                    </p>
                    <p className="mt-0.5 break-words text-[12.5px] text-[color:var(--ec-bone-dim)]">
                      {stored.health.detail}
                    </p>
                  </div>
                  <span className="ec-chip">{stored.model || "no model"}</span>
                  <button
                    type="button"
                    onClick={() => void runTest(stored.id)}
                    disabled={busyId === stored.id}
                    className="ec-button h-8 px-2.5 text-[11px]"
                  >
                    {busyId === stored.id ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3" />
                    )}
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeKey(stored.id)}
                    disabled={busyId === stored.id}
                    className="ec-button h-8 px-2.5 text-[11px]"
                    aria-label={`Remove ${stored.label}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="ec-card mt-4 p-5 text-sm text-[color:var(--ec-bone-dim)]">
              No keys yet. Add one above. GitHub needs a token here before a
              clone or a push can work.
            </p>
          )}
        </section>

        <footer className="ec-mono mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <span>{BRAND.name}</span>
          <span>
            <Link to="/agents" className="hover:text-[color:var(--ec-bone)]">
              Agent swarm →
            </Link>
          </span>
        </footer>
      </div>
    </div>
  );
}
