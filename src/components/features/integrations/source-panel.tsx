import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  ArrowRight,
  CheckCircle2,
  FolderGit2,
  Loader2,
  UploadCloud,
} from "lucide-react";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import {
  importRepo,
  listRepos,
  pushRepo,
  type RepoImportResult,
} from "#/utils/control-plane";

interface RepoRow {
  name: string;
  path: string;
  updatedAt: string | null;
  head: { commit: string | null; files: number } | null;
}

/**
 * Source in and source out.
 *
 * “In” is a real `git clone` on the server, into a folder the agent can work
 * in. “Out” is a real commit and push back to GitHub with the stored token.
 */
export function SourcePanel() {
  const navigate = useNavigate();
  const { mutateAsync: createConversation, isPending } = useCreateConversation({
    disableToast: true,
  });

  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cloned, setCloned] = useState<RepoImportResult | null>(null);
  const [repos, setRepos] = useState<RepoRow[]>([]);

  const [pushMessage, setPushMessage] = useState("");
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [pushing, setPushing] = useState(false);

  const refreshRepos = async () => {
    try {
      const response = await listRepos();
      setRepos(response.repos);
    } catch {
      setRepos([]);
    }
  };

  useEffect(() => {
    void refreshRepos();
  }, []);

  const clone = async () => {
    setBusy(true);
    setError(null);
    setCloned(null);
    try {
      const result = await importRepo({ repo, branch: branch || "main", goal });
      setCloned(result);
      await refreshRepos();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The clone failed.");
    } finally {
      setBusy(false);
    }
  };

  const workOnIt = async () => {
    if (!cloned) return;
    setBusy(true);
    setError(null);
    try {
      const conversation = await createConversation({
        query: [
          `Work in the local clone at ${cloned.path}.`,
          `Repository: ${cloned.source} (branch ${cloned.branch}).`,
          `Goal: ${goal || "Read the project, run the build and tests, and report what is broken."}`,
          "",
          "Do not clone again. Do not ask for approval.",
          "Finish with: DONE, CHANGED, CHECKED, OPEN.",
        ].join("\n"),
        entryPoint: "source_import",
      });
      navigate(`/conversations/${conversation.conversation_id}`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The agent could not start.",
      );
    } finally {
      setBusy(false);
    }
  };

  const push = async (row: RepoRow) => {
    setPushing(true);
    setPushNote(null);
    try {
      const result = await pushRepo({
        path: row.path,
        message: pushMessage || "smartoai.agents update",
        branch,
      });
      setPushNote(
        result.pushed
          ? `Pushed. Commit ${result.commit?.slice(0, 8) ?? "new"} · ${result.pushOutput}`
          : `Not pushed. ${result.pushOutput || result.committedMessage}`,
      );
      await refreshRepos();
    } catch (cause) {
      setPushNote(cause instanceof Error ? cause.message : "The push failed.");
    } finally {
      setPushing(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
      <section className="ec-panel ec-tick p-6">
        <div className="flex items-center gap-2">
          <FolderGit2 className="size-4 text-[color:var(--ec-acid)]" />
          <h2 className="text-base font-semibold">Bring the source in</h2>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
          The server clones the repository with the GitHub token you saved. The
          clone lands in a folder on this machine, and the agent works on that
          folder, so your GitHub connection is not replaced.
        </p>

        <div className="mt-4 flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-[1.5fr_1fr]">
            <label className="flex flex-col gap-1.5">
              <span className="ec-label">Repository</span>
              <input
                className="ec-input"
                value={repo}
                onChange={(event) => setRepo(event.target.value)}
                placeholder="github.com/owner/repo"
                spellCheck={false}
                data-testid="source-repo"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="ec-label">Branch</span>
              <input
                className="ec-input"
                value={branch}
                onChange={(event) => setBranch(event.target.value)}
                spellCheck={false}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="ec-label">Goal (optional)</span>
            <input
              className="ec-input"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Fix the failing test and open a pull request"
            />
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void clone()}
              disabled={busy || repo.trim().length < 3}
              className="ec-button ec-button-primary"
              data-testid="source-clone"
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FolderGit2 className="size-4" />
              )}
              Clone on the server
            </button>
            <button
              type="button"
              onClick={() => void workOnIt()}
              disabled={!cloned || busy || isPending}
              className="ec-button"
              data-testid="source-start-agent"
            >
              Start the agent <ArrowRight className="size-4" />
            </button>
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-[12.5px] text-[#ffb4ae]"
            >
              {error}
            </p>
          ) : null}

          {cloned ? (
            <div className="rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-3">
              <p className="flex items-center gap-2 text-[13px]">
                <CheckCircle2 className="size-3.5 text-[color:var(--ec-ok)]" />
                {cloned.cloned ? "Cloned" : "Updated"} {cloned.source} ·{" "}
                {cloned.files} files
              </p>
              <p className="ec-mono mt-1 break-all text-[11px] text-[color:var(--ec-bone-faint)]">
                {cloned.path} · {cloned.commit?.slice(0, 8) ?? "no commits"}{" "}
                {cloned.tokenUsed ? "· token used" : "· public clone"}
              </p>
            </div>
          ) : null}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="ec-card p-5">
          <div className="flex items-center gap-2">
            <UploadCloud className="size-4 text-[color:var(--ec-bone-dim)]" />
            <p className="text-sm font-semibold">Send the new version out</p>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
            Commits every change in the clone and pushes it back to GitHub. The
            token must have `repo` scope.
          </p>
          <input
            className="ec-input mt-3"
            value={pushMessage}
            onChange={(event) => setPushMessage(event.target.value)}
            placeholder="Commit message"
            data-testid="source-push-message"
          />

          {repos.length === 0 ? (
            <p className="mt-3 text-[12.5px] text-[color:var(--ec-bone-faint)]">
              No clone yet. Clone a repository first.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {repos.map((row) => (
                <li
                  key={row.path}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px]">
                      {row.name.replace("__", "/")}
                    </p>
                    <p className="ec-mono truncate text-[10.5px] text-[color:var(--ec-bone-faint)]">
                      {row.head?.commit?.slice(0, 8) ?? "no commit"} ·{" "}
                      {row.head?.files ?? 0} files
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void push(row)}
                    disabled={pushing}
                    className="ec-button h-8 px-2.5 text-[11px]"
                  >
                    {pushing ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : null}
                    Push
                  </button>
                </li>
              ))}
            </ul>
          )}

          {pushNote ? (
            <p className="ec-mono mt-3 break-words rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[11px] leading-relaxed text-[color:var(--ec-bone-dim)]">
              {pushNote}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
