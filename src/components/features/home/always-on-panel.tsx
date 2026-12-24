import { useTranslation } from "react-i18next";
import { ArrowUpRight, Radio, Square } from "lucide-react";
import { NavigationLink } from "#/components/shared/navigation-link";
import { ALWAYS_ON_PATH } from "#/constants/always-on";
import { I18nKey } from "#/i18n/declaration";
import type { StandingLoop } from "#/utils/control-plane";
import { cn } from "#/utils/utils";

interface AlwaysOnPanelProps {
  loops: StandingLoop[];
  stoppingId: string | null;
  onStop: (id: string) => void;
  /** Opens the 24/7 mode of the composer above. */
  onStart: () => void;
}

const linkClassName =
  "inline-flex items-center gap-1 text-xs text-muted hover:text-contrast";

function LoopRow({
  loop,
  isStopping,
  onStop,
}: {
  loop: StandingLoop;
  isStopping: boolean;
  onStop: () => void;
}) {
  const { t, i18n } = useTranslation("openhands");
  const isWorking = Boolean(loop.running);
  const nextRun = loop.nextRunAt
    ? new Date(loop.nextRunAt).toLocaleTimeString(i18n.language, {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <li
      data-testid="always-on-loop"
      className="flex flex-col gap-2 border-t border-divider px-4 py-3"
    >
      <p className="line-clamp-2 text-sm text-foreground">{loop.goal}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span
          data-testid="always-on-loop-status"
          className={cn(
            "inline-flex items-center gap-1.5",
            isWorking && "text-feedback-success",
          )}
        >
          <span
            aria-hidden
            className={cn("home-live-dot", !isWorking && "home-live-dot-idle")}
          />
          {isWorking || !nextRun
            ? t(I18nKey.HOME$ALWAYS_ON_WORKING)
            : t(I18nKey.HOME$ALWAYS_ON_NEXT_RUN, { time: nextRun })}
        </span>
        <span>{t(I18nKey.HOME$ALWAYS_ON_RUNS, { total: loop.runs })}</span>
        {loop.lastConversationId ? (
          <NavigationLink
            to={`/conversations/${loop.lastConversationId}`}
            data-testid="always-on-open-run"
            className={linkClassName}
          >
            {t(I18nKey.HOME$ALWAYS_ON_OPEN_RUN)}
            <ArrowUpRight className="size-3" aria-hidden />
          </NavigationLink>
        ) : null}
        <button
          type="button"
          data-testid="always-on-stop"
          disabled={isStopping}
          onClick={onStop}
          className={cn(linkClassName, "ml-auto disabled:opacity-50")}
        >
          <Square className="size-3" aria-hidden />
          {t(I18nKey.BUTTON$STOP)}
        </button>
      </div>
      {loop.lastError ? (
        <p className="line-clamp-2 text-xs text-feedback-warning">
          {loop.lastError}
        </p>
      ) : null}
    </li>
  );
}

/** What the 24/7 agents of this account are doing, on the home page. */
export function AlwaysOnPanel({
  loops,
  stoppingId,
  onStop,
  onStart,
}: AlwaysOnPanelProps) {
  const { t } = useTranslation("openhands");
  const isOn = loops.length > 0;

  return (
    <section
      data-testid="always-on-panel"
      aria-label={t(I18nKey.SIDEBAR$ALWAYS_ON_AGENT)}
      className="overflow-hidden rounded-xl border border-border bg-surface"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="home-command-icon shrink-0" aria-hidden>
          <Radio className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-contrast">
            {t(I18nKey.SIDEBAR$ALWAYS_ON_AGENT)}
          </h2>
          <p className="text-xs leading-relaxed text-muted">
            {t(I18nKey.HOME$ALWAYS_ON_NOTE)}
          </p>
        </div>
        {isOn ? (
          <NavigationLink
            to={ALWAYS_ON_PATH}
            data-testid="always-on-manage"
            className="home-ghost-button shrink-0"
          >
            {t(I18nKey.HOME$ALWAYS_ON_MANAGE)}
          </NavigationLink>
        ) : (
          <button
            type="button"
            data-testid="always-on-start"
            onClick={onStart}
            className="home-ghost-button shrink-0"
          >
            {t(I18nKey.HOME$ALWAYS_ON_START)}
          </button>
        )}
      </div>
      {isOn ? (
        <ul>
          {loops.map((loop) => (
            <LoopRow
              key={loop.id}
              loop={loop}
              isStopping={stoppingId === loop.id}
              onStop={() => onStop(loop.id)}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
