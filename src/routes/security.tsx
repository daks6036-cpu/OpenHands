import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  Download,
  FileArchive,
  ListChecks,
  Loader2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Wand2,
} from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { BRAND } from "#/utils/brand";
import {
  downloadRepoZip,
  fixSecurity,
  listRepos,
  scanRepo,
  uploadRepoZip,
  type SecurityScanResult,
  type ZipReport,
} from "#/utils/control-plane";
import "#/styles/brand.css";

interface RepoItem {
  name: string;
  files: number | null;
}

export default function SecurityPage() {
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [selected, setSelected] = useState("");
  const [scan, setScan] = useState<SecurityScanResult | null>(null);
  const [zipReport, setZipReport] = useState<ZipReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const zipInput = useRef<HTMLInputElement | null>(null);
  const mcpInput = useRef<HTMLInputElement | null>(null);

  const loadRepos = useCallback(async () => {
    try {
      const data = await listRepos();
      setRepos(
        data.repos.map((repo) => ({
          name: repo.name,
          files: repo.head?.files ?? null,
        })),
      );
      setSelected((current) =>
        current && data.repos.some((repo) => repo.name === current)
          ? current
          : (data.repos[0]?.name ?? ""),
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not load repositories.",
      );
    }
  }, []);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  const runScan = async () => {
    if (!selected) {
      setError("Upload a zip or import a repository first.");
      return;
    }
    setBusy("scan");
    setError(null);
    setNotice(null);
    try {
      const result = await scanRepo(selected);
      setScan(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Scan failed.");
    } finally {
      setBusy(null);
    }
  };

  const onZipPicked = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setError("Pick a .zip file.");
      return;
    }
    setBusy("upload");
    setError(null);
    setNotice(null);
    setZipReport(null);
    try {
      const name = file.name.replace(/\.zip$/i, "");
      const result = await uploadRepoZip(name, file);
      setZipReport(result.report);
      setScan(result.scan);
      setSelected(result.repo);
      setNotice(
        `Uploaded ${result.repo}: ${result.files} files were checked and unpacked.`,
      );
      await loadRepos();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed.");
    } finally {
      setBusy(null);
      if (zipInput.current) zipInput.current.value = "";
    }
  };

  const runFix = async (mode: "prompt" | "mcp", mcpFile?: File) => {
    if (!selected) {
      setError("Pick a repository first.");
      return;
    }
    setBusy(mode);
    setError(null);
    setNotice(null);
    try {
      let mcpServers: Record<string, unknown> | undefined;
      if (mcpFile) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(await mcpFile.text());
        } catch {
          throw new Error("The MCP file is not valid JSON.");
        }
        if (!parsed || typeof parsed !== "object") {
          throw new Error("The MCP file has no server list.");
        }
        const raw = parsed as Record<string, unknown>;
        mcpServers =
          raw.mcpServers && typeof raw.mcpServers === "object"
            ? (raw.mcpServers as Record<string, unknown>)
            : raw;
      }
      const result = await fixSecurity({
        path: selected,
        mode,
        ...(mcpServers ? { mcpServers } : {}),
      });
      setNotice(
        mode === "mcp"
          ? `Fix run started with your MCP tools (run ${result.run.id.slice(0, 8)}).`
          : `Fix run started with the agent prompt (run ${result.run.id.slice(0, 8)}).`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Fix run failed.");
    } finally {
      setBusy(null);
      if (mcpInput.current) mcpInput.current.value = "";
    }
  };

  const downloadZip = async () => {
    if (!selected) return;
    setBusy("download");
    setError(null);
    try {
      const blob = await downloadRepoZip(selected);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${selected}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Download failed.");
    } finally {
      setBusy(null);
    }
  };

  const findings = scan?.findings ?? [];
  const summary = scan?.summary ?? { high: 0, medium: 0, low: 0 };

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
              <p className="ec-label">Security scan</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Find bugs before a hacker does
              </h1>
            </div>
          </div>
          <Link
            to="/system-check"
            className="ec-mono flex items-center gap-1.5 text-[11px] text-[color:var(--ec-bone-dim)] hover:text-[color:var(--ec-bone)]"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            System check
          </Link>
        </header>

        <p className="relative mt-4 max-w-2xl text-sm leading-relaxed text-[color:var(--ec-bone-dim)]">
          Upload a project zip or pick an imported repository. The scan looks
          for secrets, injection risks, unsafe HTML, disabled TLS checks and
          weak hashes. It never shows the secret value. Then pick one of the two
          fixes: an agent prompt, or an MCP server you drop in.
        </p>

        <section className="relative mt-8 rounded-xl border border-[color:var(--ec-line)] bg-black/20 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Repository"
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
              className="h-9 min-w-48 flex-1 rounded-lg border border-[color:var(--ec-line)] bg-black/40 px-3 text-sm"
              data-testid="security-repo-select"
            >
              {repos.length === 0 ? (
                <option value="">No repositories yet</option>
              ) : null}
              {repos.map((repo) => (
                <option key={repo.name} value={repo.name}>
                  {repo.name}
                  {repo.files === null ? "" : ` (${repo.files} files)`}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void runScan()}
              disabled={busy !== null || !selected}
              className="ec-button h-9 px-3 text-xs"
              data-testid="security-scan"
            >
              {busy === "scan" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ListChecks className="size-3.5" />
              )}
              Scan
            </button>
            <input
              ref={zipInput}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              data-testid="security-zip-input"
              onChange={(event) =>
                void onZipPicked(event.target.files?.[0] ?? undefined)
              }
            />
            <button
              type="button"
              onClick={() => zipInput.current?.click()}
              disabled={busy !== null}
              className="ec-button h-9 px-3 text-xs"
              data-testid="security-upload"
            >
              {busy === "upload" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <FileArchive className="size-3.5" />
              )}
              Upload zip
            </button>
            <button
              type="button"
              onClick={() => void downloadZip()}
              disabled={busy !== null || !selected}
              className="ec-button h-9 px-3 text-xs"
              data-testid="security-download"
            >
              {busy === "download" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Download className="size-3.5" />
              )}
              Download zip
            </button>
          </div>
          <p className="ec-mono mt-3 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
            Zip checks: path tricks, symlinks, executables, zip bombs and keys
            inside files. The limit is 64 MB per zip.
          </p>
        </section>

        {error ? (
          <p
            role="alert"
            className="relative mt-4 flex items-start gap-2 rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-sm"
            data-testid="security-error"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {error}
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            className="relative mt-4 flex items-start gap-2 rounded-lg border border-[color:var(--ec-ok)]/40 bg-[color:var(--ec-ok)]/10 px-3 py-2 text-sm"
            data-testid="security-notice"
          >
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            {notice}
          </p>
        ) : null}

        {zipReport ? (
          <section
            className="relative mt-4 rounded-xl border border-[color:var(--ec-line)] bg-black/20 p-4"
            data-testid="security-zip-report"
          >
            <h2 className="text-sm font-semibold">
              Zip report: {zipReport.entries} files ·{" "}
              {(zipReport.totalBytes / 1048576).toFixed(2)} MB unpacked ·{" "}
              {zipReport.ok ? "safe" : "blocked"}
            </h2>
            {zipReport.findings.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1 text-xs">
                {zipReport.findings.map((item, index) => (
                  <li key={index} className="flex gap-2">
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[color:var(--ec-warn)]" />
                    <span>
                      <strong>
                        {item.level === "block" ? "Blocked" : "Note"}
                      </strong>
                      {item.entry ? ` · ${item.entry}` : ""} — {item.message}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-[color:var(--ec-bone-dim)]">
                No unsafe file was found in this zip.
              </p>
            )}
          </section>
        ) : null}

        {scan ? (
          <section
            className="relative mt-6 rounded-xl border border-[color:var(--ec-line)] bg-black/20 p-4"
            data-testid="security-results"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="size-4" />
                {scan.repo}: {findings.length} finding
                {findings.length === 1 ? "" : "s"} in {scan.filesScanned} files
              </h2>
              <span className="ec-mono flex gap-3 text-[10.5px] uppercase tracking-[0.12em]">
                <span className="text-[color:var(--ec-bad)]">
                  high {summary.high}
                </span>
                <span className="text-[color:var(--ec-warn)]">
                  medium {summary.medium}
                </span>
                <span className="text-[color:var(--ec-bone-dim)]">
                  low {summary.low}
                </span>
              </span>
            </div>

            {findings.length === 0 ? (
              <p className="mt-3 text-sm text-[color:var(--ec-bone-dim)]">
                No rule matched. That is a good sign, not a proof. Check auth,
                input handling and dependencies too.
              </p>
            ) : (
              <ul className="mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto text-xs">
                {findings.map((item, index) => (
                  <li
                    key={`${item.file}:${item.line}:${item.rule}:${index}`}
                    className="rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`ec-mono rounded px-1.5 py-0.5 text-[10px] uppercase tracking-[0.1em] ${
                          item.severity === "high"
                            ? "bg-[color:var(--ec-bad)]/20 text-[color:var(--ec-bad)]"
                            : item.severity === "medium"
                              ? "bg-[color:var(--ec-warn)]/20 text-[color:var(--ec-warn)]"
                              : "bg-white/10 text-[color:var(--ec-bone-dim)]"
                        }`}
                      >
                        {item.severity}
                      </span>
                      <span className="ec-mono text-[color:var(--ec-bone-dim)]">
                        {item.file}
                        {item.line ? `:${item.line}` : ""}
                      </span>
                      <span className="ec-mono text-[10px] uppercase tracking-[0.1em] text-[color:var(--ec-bone-faint)]">
                        {item.rule}
                      </span>
                    </div>
                    <p className="mt-1 text-[color:var(--ec-bone-dim)]">
                      {item.message}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-5 border-t border-[color:var(--ec-line)] pt-4">
              <p className="text-sm font-semibold">Two ways to solve it</p>
              <p className="mt-1 text-xs text-[color:var(--ec-bone-dim)]">
                Both start a real agent run on this repository. The run uses
                your saved provider key and applies the fix to the files.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void runFix("prompt")}
                  disabled={busy !== null || !selected}
                  className="ec-button ec-button-primary h-9 px-3 text-xs"
                  data-testid="security-fix-prompt"
                >
                  {busy === "prompt" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="size-3.5" />
                  )}
                  Option 1: fix with a prompt
                </button>
                <input
                  ref={mcpInput}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  data-testid="security-mcp-input"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void runFix("mcp", file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => mcpInput.current?.click()}
                  disabled={busy !== null || !selected}
                  className="ec-button h-9 px-3 text-xs"
                  data-testid="security-fix-mcp"
                >
                  {busy === "mcp" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plug className="size-3.5" />
                  )}
                  Option 2: drop in MCP and fix
                </button>
                <button
                  type="button"
                  onClick={() => void runScan()}
                  disabled={busy !== null || !selected}
                  className="ec-button h-9 px-3 text-xs"
                  data-testid="security-rescan"
                >
                  <RefreshCw className="size-3.5" />
                  Scan again
                </button>
              </div>
              <p className="ec-mono mt-3 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
                Option 2 accepts an MCP config JSON file with a “mcpServers”
                map. It installs that server, then runs the fix with its tools.
              </p>
            </div>
          </section>
        ) : null}

        <footer className="ec-mono relative mt-10 flex flex-wrap gap-4 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <Link to="/privacy" className="hover:text-[color:var(--ec-bone)]">
            Privacy policy
          </Link>
          <Link to="/terms" className="hover:text-[color:var(--ec-bone)]">
            Terms of use
          </Link>
          <span>{BRAND.supportEmail}</span>
        </footer>
      </div>
    </div>
  );
}
