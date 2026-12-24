import { useTranslation } from "react-i18next";
import { Mascot } from "#/components/shared/brand/mascot";
import { Typography } from "#/ui/typography";
import { I18nKey } from "#/i18n/declaration";

export function HomeHeaderTitle() {
  const { t } = useTranslation("openhands");

  return (
    <div className="flex w-full flex-col items-center gap-3 py-2">
      <Mascot size={84} simple />
      <Typography.H1 className="home-hero-title w-full text-center">
        {t(I18nKey.HOME$WHAT_TO_WORK_ON)}
      </Typography.H1>
      <p
        data-testid="home-header-subtitle"
        className="max-w-xl text-center text-text-tertiary"
      >
        {t(I18nKey.HOME$ENGINEERING_TASKS_SUBHEADER)}
      </p>
    </div>
  );
}
