import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, Clock3, Plug, Sparkles, Wand2 } from "lucide-react";
import { useNavigation } from "#/context/navigation-context";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { extensionModuleCardSurfaceClassName } from "#/utils/extension-module-card-classes";
import { RatingSummaryBlock } from "./rating-summary";
import { Mascot } from "#/components/shared/brand/mascot";
import { FoundationCredit } from "#/components/shared/brand/attribution";

interface CommandCard {
  key: string;
  title: I18nKey;
  body: I18nKey;
  meta: I18nKey;
  to: string;
  icon: ComponentType<{ className?: string }>;
}

const CARDS: CommandCard[] = [
  {
    key: "skills",
    title: I18nKey.HOME$COMMAND_SKILLS_TITLE,
    body: I18nKey.HOME$COMMAND_SKILLS_BODY,
    meta: I18nKey.HOME$COMMAND_SKILLS_META,
    to: "/skills?add=1",
    icon: Sparkles,
  },
  {
    key: "connectors",
    title: I18nKey.HOME$COMMAND_CONNECTORS_TITLE,
    body: I18nKey.HOME$COMMAND_CONNECTORS_BODY,
    meta: I18nKey.HOME$COMMAND_CONNECTORS_META,
    to: "/mcp?add=1",
    icon: Plug,
  },
  {
    key: "always-on",
    title: I18nKey.HOME$COMMAND_ALWAYS_ON_TITLE,
    body: I18nKey.HOME$COMMAND_ALWAYS_ON_BODY,
    meta: I18nKey.HOME$COMMAND_ALWAYS_ON_META,
    to: "/automations",
    icon: Clock3,
  },
];

/**
 * Command centre below the home composer. It turns the agent from a one-shot
 * chat into a setup the user can grow: skills, connectors and always-on work.
 * The reveal is a real scroll-driven animation (`.scroll-reveal`).
 */
export function HomeCommandCenter() {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();

  return (
    <section
      data-testid="home-command-center"
      aria-label={t(I18nKey.HOME$COMMAND_TITLE)}
      className="home-command-center scroll-reveal mx-auto w-full max-w-200 px-4 md:px-8"
    >
      <div className="home-command-aurora" aria-hidden="true" />

      <div className="relative flex flex-col gap-4">
        <header className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 items-end gap-2">
            <Mascot size={72} simple className="hidden shrink-0 sm:block" />
            <div className="min-w-0">
              <p className="home-live-badge">
                <span className="home-live-dot" aria-hidden="true" />
                {t(I18nKey.HOME$COMMAND_ALWAYS_ON)}
              </p>
              <h2 className="mt-2 text-lg font-semibold text-foreground">
                {t(I18nKey.HOME$COMMAND_TITLE)}
              </h2>
              <p className="mt-1 max-w-xl text-sm leading-relaxed text-tertiary-light">
                {t(I18nKey.HOME$COMMAND_BODY)}
              </p>
              <RatingSummaryBlock compact className="mt-2" />
            </div>
          </div>
          <button
            type="button"
            data-testid="home-command-customize"
            onClick={() => navigate("/customize")}
            className="home-ghost-button shrink-0 self-start sm:self-auto"
          >
            <Wand2 className="size-4" aria-hidden />
            {t(I18nKey.HOME$COMMAND_CUSTOMIZE)}
          </button>
        </header>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.key}
                type="button"
                data-testid={`home-command-${card.key}`}
                onClick={() => navigate(card.to)}
                className={cn(
                  "home-command-card group border border-border text-left",
                  extensionModuleCardSurfaceClassName,
                )}
              >
                <span className="home-command-icon" aria-hidden="true">
                  <Icon className="size-4" />
                </span>
                <span className="mt-3 flex items-center gap-1 text-sm font-semibold text-foreground">
                  {t(card.title)}
                  <ArrowUpRight
                    className="size-3.5 -translate-x-0.5 translate-y-0.5 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:translate-y-0 group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-tertiary-light">
                  {t(card.body)}
                </span>
                <span className="mt-3 block text-2xs font-medium text-tertiary-alt">
                  {t(card.meta)}
                </span>
              </button>
            );
          })}
        </div>

        <FoundationCredit compact />
      </div>
    </section>
  );
}
