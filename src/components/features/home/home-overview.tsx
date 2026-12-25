import { useTranslation } from "react-i18next";
import { Activity, Bot, Clock, Code2, Play } from "lucide-react";
import { NavigationLink } from "#/components/shared/navigation-link";
import { ALWAYS_ON_PATH } from "#/constants/always-on";
import { I18nKey } from "#/i18n/declaration";
import type { StandingLoop } from "#/utils/control-plane";
import { cn } from "#/utils/utils";

interface HomeOverviewProps {
  loops: StandingLoop[];
  /** The current time, injectable so the greeting can be tested. */
  now?: Date;
  /** Scrolls the page to the task composer. */
  onStartTask: () => void;
}

/** Morning until noon, afternoon until 18:00, then evening. */
export function greetingKey(hour: number): I18nKey {
  if (hour < 12) return I18nKey.HOME$OVERVIEW_GREETING_MORNING;
  if (hour < 18) return I18nKey.HOME$OVERVIEW_GREETING_AFTERNOON;
  return I18nKey.HOME$OVERVIEW_GREETING_EVENING;
}

/** The earliest upcoming run among the active agents, or null. */
export function nextRunOf(loops: StandingLoop[], now: Date): Date | null {
  let next: Date | null = null;
  for (const loop of loops) {
    if (loop.status !== "active" || !loop.nextRunAt) continue;
    const at = new Date(loop.nextRunAt);
    if (Number.isNaN(at.getTime()) || at.getTime() < now.getTime()) continue;
    if (!next || at < next) next = at;
  }
  return next;
}

function StatCard({
  icon: Icon,
  label,
  value,
  testId,
}: {
  icon: typeof Bot;
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-1 items-center gap-3 rounded-xl border border-divider bg-base-secondary/60 px-4 py-3"
    >
      <span className="flex size-9 items-center justify-center rounded-lg bg-primary/15 text-primary">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="text-xs text-muted">{label}</span>
        <span className="truncate text-base font-semibold text-contrast">
          {value}
        </span>
      </div>
    </div>
  );
}

export function HomeOverview({ loops, now, onStartTask }: HomeOverviewProps) {
  const { t, i18n } = useTranslation("openhands");
  const current = now ?? new Date();

  const activeCount = loops.filter((loop) => loop.status === "active").length;
  const totalRuns = loops.reduce((sum, loop) => sum + loop.runs, 0);
  const next = nextRunOf(loops, current);
  const nextText = next
    ? next.toLocaleTimeString(i18n.language, {
        hour: "2-digit",
        minute: "2-digit",
      })
    : t(I18nKey.HOME$OVERVIEW_NONE);

  return (
    <section
      data-testid="home-overview"
      className="mx-auto flex w-full max-w-200 flex-col gap-6 pt-6 md:px-4"
    >
      <header className="flex flex-col gap-1">
        <h1
          data-testid="home-overview-greeting"
          className="text-2xl font-semibold text-contrast"
        >
          {t(greetingKey(current.getHours()))}
        </h1>
        <p className="text-sm text-muted">
          {t(I18nKey.HOME$OVERVIEW_SUBTITLE)}
        </p>
      </header>

      <div className="flex flex-col gap-3 md:flex-row">
        <StatCard
          icon={Bot}
          label={t(I18nKey.HOME$OVERVIEW_ACTIVE_AGENTS)}
          value={String(activeCount)}
          testId="home-stat-agents"
        />
        <StatCard
          icon={Activity}
          label={t(I18nKey.HOME$OVERVIEW_TOTAL_RUNS)}
          value={String(totalRuns)}
          testId="home-stat-runs"
        />
        <StatCard
          icon={Clock}
          label={t(I18nKey.HOME$OVERVIEW_NEXT_RUN)}
          value={nextText}
          testId="home-stat-next"
        />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <NavigationLink
          to={ALWAYS_ON_PATH}
          data-testid="home-action-agents"
          className={cn(
            "group flex items-start gap-3 rounded-xl border border-divider bg-base-secondary/60 p-4",
            "hover:border-primary/60 hover:bg-base-secondary",
          )}
        >
          <Play className="mt-0.5 size-4 text-primary" aria-hidden />
          <span className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-contrast">
              {t(I18nKey.HOME$OVERVIEW_ACTION_AGENTS_TITLE)}
            </span>
            <span className="text-xs text-muted">
              {t(I18nKey.HOME$OVERVIEW_ACTION_AGENTS_DESC)}
            </span>
          </span>
        </NavigationLink>

        <button
          type="button"
          data-testid="home-action-task"
          onClick={onStartTask}
          className={cn(
            "group flex items-start gap-3 rounded-xl border border-divider bg-base-secondary/60 p-4 text-left",
            "hover:border-primary/60 hover:bg-base-secondary",
          )}
        >
          <Code2 className="mt-0.5 size-4 text-primary" aria-hidden />
          <span className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-contrast">
              {t(I18nKey.HOME$OVERVIEW_ACTION_TASK_TITLE)}
            </span>
            <span className="text-xs text-muted">
              {t(I18nKey.HOME$OVERVIEW_ACTION_TASK_DESC)}
            </span>
          </span>
        </button>
      </div>
    </section>
  );
}
