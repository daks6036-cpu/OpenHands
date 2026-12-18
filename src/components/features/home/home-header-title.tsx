import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { BRAND } from "#/utils/brand";

/**
 * Home hero. It states what the product is in one line before the composer:
 * an always-on agent, not a chat box with a prompt.
 */
export function HomeHeaderTitle() {
  const { t } = useTranslation("openhands");

  return (
    <div className="flex w-full flex-col items-center gap-3 py-2">
      <span className="ec-chip ec-chip-acid">
        <span className="ec-dot ec-dot-live" aria-hidden="true" />
        {BRAND.tagline}
      </span>

      <h1 className="ec-display max-w-3xl text-center text-[clamp(2rem,4.4vw,3.4rem)] text-foreground">
        {t(I18nKey.HOME$WHAT_TO_WORK_ON)}
      </h1>

      <p
        data-testid="home-header-subtitle"
        className="max-w-xl text-center text-sm leading-relaxed text-text-tertiary"
      >
        {t(I18nKey.HOME$ENGINEERING_TASKS_SUBHEADER)}
      </p>
    </div>
  );
}
