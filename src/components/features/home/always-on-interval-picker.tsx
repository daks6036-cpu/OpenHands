import { useTranslation } from "react-i18next";
import { ALWAYS_ON_INTERVALS } from "#/constants/always-on";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";

interface AlwaysOnIntervalPickerProps {
  value: number;
  onChange: (minutes: number) => void;
}

/** How often the 24/7 agent starts its next run. */
export function AlwaysOnIntervalPicker({
  value,
  onChange,
}: AlwaysOnIntervalPickerProps) {
  const { t } = useTranslation("openhands");
  const label = t(I18nKey.HOME$ALWAYS_ON_INTERVAL);

  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid="always-on-interval"
      className="flex flex-wrap items-center gap-1.5 text-sm"
    >
      <span className="mr-0.5 text-muted" aria-hidden>
        {label}
      </span>
      {ALWAYS_ON_INTERVALS.map((option) => {
        const isActive = option.minutes === value;
        return (
          <button
            key={option.minutes}
            type="button"
            role="radio"
            aria-checked={isActive}
            data-testid={`always-on-interval-${option.minutes}`}
            onClick={() => onChange(option.minutes)}
            className={cn(
              "rounded-full border px-2.5 py-1 leading-5",
              isActive
                ? "border-logo bg-interactive-selected text-contrast"
                : "border-border text-muted hover:text-contrast",
            )}
          >
            {option.label ?? t(I18nKey.HOME$ALWAYS_ON_NONSTOP)}
          </button>
        );
      })}
    </div>
  );
}
