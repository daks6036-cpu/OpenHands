import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  Bot,
  CheckCircle2,
  CircleAlert,
  FileCode2,
  Loader2,
  Upload,
} from "lucide-react";
import {
  deleteSkill,
  detectAgentClis,
  getControlPlaneState,
  uploadSkill,
  type SkillRecord,
} from "#/utils/control-plane";

interface DetectedAgent {
  id: string;
  label: string;
  command: string;
  version: string;
}

/**
 * Other agents and other skills.
 *
 * The server looks for known coding-agent CLIs and reports what is actually
 * installed. A detected CLI can be wired through the agent settings, which is
 * the same ACP path the app already uses. Uploaded skills are written to the
 * server skill folder and listed here.
 */
export function AgentsPanel() {
  const [agents, setAgents] = useState<DetectedAgent[] | null>(null);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [skillName, setSkillName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    try {
      const [detected, state] = await Promise.all([
        detectAgentClis(),
        getControlPlaneState(),
      ]);
      setAgents(detected.agents);
      setSkills(state.skills);
    } catch (cause) {
      setNote(
        cause instanceof Error ? cause.message : "Could not read the server.",
      );
      setAgents([]);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const handleSkill = async (file: File) => {
    setBusy(true);
    setNote(null);
    try {
      const content = await file.text();
      const name =
        skillName.trim() ||
        file.name
          .replace(/\.(md|markdown|txt|json)$/i, "")
          .replace(/\s+/g, "-");
      const result = await uploadSkill({ name, filename: file.name, content });
      const dirs = result.installed
        .filter((item) => item.ok)
        .map((item) => item.dir);
      setNote(
        `Installed ${result.skill.name} in ${dirs.length} skill folder${dirs.length === 1 ? "" : "s"}. ${
          result.skill.agentSeesSkill
            ? "The agent server lists it now."
            : "The agent server reads these folders on its next run."
        }`,
      );
      setSkillName("");
      await refresh();
    } catch (cause) {
      setNote(
        cause instanceof Error ? cause.message : "The skill was not saved.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <section className="ec-panel ec-tick p-6">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-[color:var(--ec-acid)]" />
          <h2 className="text-base font-semibold">
            Other agents on this machine
          </h2>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
          The server checks for coding-agent CLIs. This is a real check: a name
          below was found on this machine and answered with its version. Wire
          one through agent settings to use it as the working agent.
        </p>

        <div className="mt-4 flex flex-col gap-2">
          {agents === null ? (
            <p className="text-[13px] text-[color:var(--ec-bone-faint)]">
              <Loader2 className="mr-2 inline size-3.5 animate-spin" />
              Checking…
            </p>
          ) : agents.length === 0 ? (
            <p className="text-[13px] text-[color:var(--ec-bone-dim)]">
              No agent CLI was found on this server. Install one, or use the
              built-in agent — it needs no extra program.
            </p>
          ) : (
            agents.map((agent) => (
              <div
                key={agent.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2"
              >
                <CheckCircle2 className="size-3.5 text-[color:var(--ec-ok)]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">{agent.label}</p>
                  <p className="ec-mono truncate text-[10.5px] text-[color:var(--ec-bone-faint)]">
                    {agent.command} · {agent.version || "found"}
                  </p>
                </div>
                <Link
                  to="/settings/agent"
                  className="ec-button h-8 px-2.5 text-[11px]"
                >
                  Configure
                </Link>
              </div>
            ))
          )}
        </div>

        <div className="ec-hairline my-5" />

        <p className="ec-label">Remote agent over HTTP</p>
        <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
          Any agent that speaks the Agent Server API can be reached as a second
          backend: add its URL and key in the backend picker. That is how an
          external agent joins this app without a custom plugin.
        </p>
        <Link
          to="/settings/runtime"
          className="ec-button mt-3 h-9 px-3 text-xs"
        >
          Runtime settings
        </Link>
      </section>

      <section className="flex flex-col gap-4">
        <div className="ec-card p-5">
          <div className="flex items-center gap-2">
            <FileCode2 className="size-4 text-[color:var(--ec-bone-dim)]" />
            <p className="text-sm font-semibold">Add a skill</p>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
            A skill is a Markdown file that tells the agent how to do a task.
            The server writes it into the folders the Agent Server reads (
            <span className="ec-mono">~/.agents/skills</span> and the
            persistence folder). It stays after you close the tab.
          </p>
          <input
            className="ec-input mt-3"
            value={skillName}
            onChange={(event) => setSkillName(event.target.value)}
            placeholder="Skill name (optional)"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={busy}
              className="ec-button ec-button-primary h-9 px-3 text-xs"
              data-testid="skill-upload"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Upload className="size-3.5" />
              )}
              Upload SKILL.md
            </button>
            <Link to="/skills" className="ec-button h-9 px-3 text-xs">
              Open skills
            </Link>
          </div>
          <input
            ref={input}
            type="file"
            accept=".md,.markdown,.txt,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleSkill(file);
              event.target.value = "";
            }}
          />
          {note ? (
            <p className="mt-3 break-words rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[11.5px] text-[color:var(--ec-bone-dim)]">
              {note}
            </p>
          ) : null}
        </div>

        <div className="ec-card p-5">
          <p className="ec-label">Uploaded skills</p>
          {skills.length === 0 ? (
            <p className="mt-2 flex items-start gap-2 text-[12.5px] text-[color:var(--ec-bone-dim)]">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[color:var(--ec-warn)]" />
              None yet.
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {skills.map((skill) => (
                <li key={skill.name} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px]">{skill.name}</p>
                    <p className="ec-mono truncate text-[10px] text-[color:var(--ec-bone-faint)]">
                      {skill.filename} · {skill.bytes} bytes ·{" "}
                      {skill.installedDirs?.length ?? 0} folder
                      {(skill.installedDirs?.length ?? 0) === 1 ? "" : "s"}
                      {skill.agentSeesSkill ? " · live" : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteSkill(skill.name).then(refresh)}
                    className="ec-button h-7 px-2 text-[10.5px]"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
