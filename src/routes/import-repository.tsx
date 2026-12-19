import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowRight,
  Archive,
  GitBranch,
  GitFork,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import { useConversationStore } from "#/stores/conversation-store";
import { validateFiles } from "#/utils/file-validation";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { BRAND } from "#/utils/brand";
import "#/styles/brand.css";

const REPO_PATTERN =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const SHORTHAND_PATTERN = /^([\w.-]+)\/([\w.-]+)$/;

interface ParsedRepo {
  owner: string;
  repo: string;
  url: string;
}

function parseRepo(input: string): ParsedRepo | null {
  const value = input.trim();
  const full = REPO_PATTERN.exec(value);
  if (full) {
    const [, owner, repo] = full;
    return { owner, repo, url: `https://github.com/${owner}/${repo}` };
  }
  const short = SHORTHAND_PATTERN.exec(value);
  if (short) {
    const [, owner, repo] = short;
    return { owner, repo, url: `https://github.com/${owner}/${repo}` };
  }
  return null;
}

function buildImportPrompt(
  repo: ParsedRepo,
  branch: string,
  goal: string,
): string {
  const task =
    goal.trim() || "Get the project running and report what it needs.";
  return [
    `Import the GitHub repository ${repo.url}.`,
    `Check out the "${branch}" branch.`,
    "Clone it into the workspace if it is not there yet. Do not overwrite local work.",
    "",
    `Goal: ${task}`,
    "",
    "Then:",
    "1. Read the README and the dependency files.",
    "2. Install dependencies and run the build or test command you find.",
    "3. Fix blocking errors only. Do not rewrite the project.",
    "4. Finish with a short report: what you changed, what passed, what still fails.",
  ].join("\n");
}

export default function ImportRepositoryPage() {
  const navigate = useNavigate();
  const { mutateAsync: createConversation, isPending } = useCreateConversation({
    disableToast: true,
  });
  const [source, setSource] = useState("");
  const [branch, setBranch] = useState("main");
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stagedArchive, setStagedArchive] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const parsed = parseRepo(source);

  const handleImport = async () => {
    setError(null);
    if (!parsed) {
      setError("Paste a GitHub URL like https://github.com/owner/repo.");
      return;
    }
    try {
      const data = await createConversation({
        query: buildImportPrompt(parsed, branch.trim() || "main", goal),
        entryPoint: "github_import",
      });
      navigate(`/conversations/${data.conversation_id}`);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not start the import. Check the server and try again.",
      );
    }
  };

  const stageArchive = (files: File[]) => {
    const validation = validateFiles(files);
    if (!validation.isValid) {
      displayErrorToast(
        validation.errorMessage ?? "That archive is too large.",
      );
      return;
    }
    useConversationStore.getState().addFiles(files);
    setStagedArchive(files.map((file) => file.name).join(", "));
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
              <p className="ec-label">Import</p>
              <h1 className="text-lg font-semibold tracking-tight">
                Bring a repository in
              </h1>
            </div>
          </div>
          <Link to="/conversations" className="ec-button h-9 px-3 text-xs">
            Back to work
          </Link>
        </header>

        <div className="relative mt-10 grid gap-8 lg:grid-cols-[1.35fr_1fr]">
          <section className="ec-panel ec-tick p-6 sm:p-8">
            <p className="ec-label">Source 01</p>
            <h2 className="ec-display mt-2 text-3xl">GitHub</h2>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-[color:var(--ec-bone-dim)]">
              The agent clones the repo inside your workspace, installs it and
              starts on the goal you give. Your GitHub token stays in the
              server-side secret store; it is never written into the prompt.
            </p>

            <div className="mt-6 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="ec-label">Repository</span>
                <div className="relative">
                  <GitFork className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[color:var(--ec-bone-faint)]" />
                  <input
                    className="ec-input pl-9"
                    value={source}
                    onChange={(event) => setSource(event.target.value)}
                    placeholder="github.com/owner/repo"
                    spellCheck={false}
                    data-testid="import-source"
                  />
                </div>
              </label>

              <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">Branch</span>
                  <div className="relative">
                    <GitBranch className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[color:var(--ec-bone-faint)]" />
                    <input
                      className="ec-input pl-9"
                      value={branch}
                      onChange={(event) => setBranch(event.target.value)}
                      spellCheck={false}
                    />
                  </div>
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="ec-label">First goal (optional)</span>
                  <input
                    className="ec-input"
                    value={goal}
                    onChange={(event) => setGoal(event.target.value)}
                    placeholder="Fix the failing build and add tests"
                  />
                </label>
              </div>

              {parsed ? (
                <div className="flex items-center gap-3 rounded-xl border border-[color:var(--ec-line)] bg-black/30 px-4 py-3">
                  <GitFork className="size-5 text-[color:var(--ec-bone-dim)]" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {parsed.owner}/{parsed.repo}
                    </p>
                    <p className="ec-mono truncate text-[11px] text-[color:var(--ec-bone-faint)]">
                      {parsed.url} · {branch || "main"}
                    </p>
                  </div>
                  <span className="ec-chip ec-chip-acid ml-auto">ready</span>
                </div>
              ) : null}

              {error ? (
                <p
                  role="alert"
                  className="rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-xs text-[#ffb4ae]"
                >
                  {error}
                </p>
              ) : null}

              <button
                type="button"
                onClick={handleImport}
                disabled={isPending || !parsed}
                className="ec-button ec-button-primary mt-1 self-start"
                data-testid="import-start"
              >
                {isPending ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Starting…
                  </>
                ) : (
                  <>
                    Start work <ArrowRight className="size-4" />
                  </>
                )}
              </button>
            </div>

            <div className="ec-hairline my-8" />

            <p className="ec-label">Source 02</p>
            <h3 className="mt-2 text-base font-semibold">A local archive</h3>
            <p className="mt-1 text-sm text-[color:var(--ec-bone-dim)]">
              Drop a zip of a project. Large archives are accepted; the file is
              uploaded in one pass and never read into page memory.
            </p>

            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInput.current?.click()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  fileInput.current?.click();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                stageArchive(Array.from(event.dataTransfer.files));
              }}
              data-testid="import-dropzone"
              className={`mt-4 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
                dragging
                  ? "border-[color:var(--ec-acid)] bg-[color:var(--ec-acid)]/5"
                  : "border-[color:var(--ec-line-strong)] hover:border-[color:var(--ec-bone-faint)]"
              }`}
            >
              <Archive className="size-5 text-[color:var(--ec-bone-dim)]" />
              <p className="text-sm">
                {stagedArchive ?? "Drop a .zip here, or click to pick one"}
              </p>
              <p className="ec-mono text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
                Up to 5 GB · staged for the composer
              </p>
            </div>
            <input
              ref={fileInput}
              type="file"
              accept=".zip,.tar,.gz,.tgz,application/zip"
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) stageArchive(files);
                event.target.value = "";
              }}
            />
            {stagedArchive ? (
              <button
                type="button"
                onClick={() => navigate("/conversations")}
                className="ec-button mt-3 h-9 px-3 text-xs"
              >
                Open composer with the archive
              </button>
            ) : null}
          </section>

          <aside className="flex flex-col gap-4">
            <div className="ec-card p-5">
              <p className="ec-label">What the agent does</p>
              <ol className="mt-3 flex flex-col gap-3">
                {[
                  "Clone the repository into the workspace and check out the branch.",
                  "Read the project, install dependencies, run the build and tests.",
                  "Fix blocking errors without rewriting your code.",
                  "Post a run report with the diff, the checks and the gaps.",
                ].map((step, index) => (
                  <li key={step} className="flex gap-3 text-sm leading-relaxed">
                    <span className="ec-mono text-[11px] text-[color:var(--ec-acid)]">
                      0{index + 1}
                    </span>
                    <span className="text-[color:var(--ec-bone-dim)]">
                      {step}
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="ec-card p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-[color:var(--ec-ok)]" />
                <p className="text-sm font-medium">GitHub access stays</p>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                The repository you already connected keeps working. The clone
                uses the same server-side token, so this does not replace or
                disconnect your GitHub account.
              </p>
              <Link
                to="/settings/secrets"
                className="ec-mono mt-3 inline-block text-[11px] uppercase tracking-[0.12em] text-[color:var(--ec-acid)] hover:underline"
              >
                Check stored secrets →
              </Link>
            </div>

            <div className="ec-card p-5">
              <p className="ec-label">Need a different host?</p>
              <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                GitLab and Bitbucket work through the same connector settings.
              </p>
              <Link
                to="/mcp"
                className="ec-mono mt-3 inline-block text-[11px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-dim)] hover:text-[color:var(--ec-bone)]"
              >
                Open connectors →
              </Link>
            </div>
          </aside>
        </div>

        <footer className="ec-mono mt-12 flex items-center justify-between border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <span>{BRAND.name}</span>
          <span>Import runs in the same workspace as your other work</span>
        </footer>
      </div>
    </div>
  );
}
