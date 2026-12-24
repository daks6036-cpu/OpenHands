import { useTranslation } from "react-i18next";
import { FaTriangleExclamation } from "react-icons/fa6";
import { I18nKey } from "#/i18n/declaration";
import { useNavigation } from "#/context/navigation-context";
import { useFreeModel } from "#/hooks/use-free-model";
import { useLlmConfigured } from "#/hooks/use-llm-configured";
import { BrandButton } from "#/components/features/settings/brand-button";
import { Typography } from "#/ui/typography";
import { getLockedCloudHost } from "#/api/agent-server-config";

/**
 * Warns the user on the home screen when the active agent has no usable LLM —
 * most notably after they skip onboarding, which persists no settings. Offers
 * two ways out, so the failure is communicated up front instead of surfacing
 * only when a conversation attempt errors out: LLM settings, and the free model
 * for a guest without an API key where the server can run it.
 *
 * Renders nothing while settings load (avoids a flash) or once the LLM is
 * configured; the settings query refetches after a key is saved, so the banner
 * unmounts on its own.
 */
// @spec WN-001 — Home no-LLM warning icon uses theme-aware warning feedback
export function LlmNotConfiguredBanner() {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const { isConfigured, isLoading } = useLlmConfigured();
  const isLockedToCloud = getLockedCloudHost() !== null;
  const isShown = !isLoading && !isConfigured;
  const freeModel = useFreeModel({ enabled: isShown && !isLockedToCloud });

  if (!isShown) {
    return null;
  }

  const offersFreeModel = freeModel.status?.available === true;
  const { state, error } = freeModel.status ?? {};

  return (
    <div
      data-testid="home-llm-not-configured-banner"
      role="alert"
      className="mt-3 flex w-full flex-col gap-3 rounded-xl border border-border bg-surface-raised px-4 py-3 text-foreground sm:flex-row sm:items-center sm:justify-between sm:py-4"
    >
      <div className="flex min-w-0 items-start sm:items-center">
        <div className="flex-shrink-0">
          <FaTriangleExclamation className="align-middle text-feedback-warning" />
        </div>
        <div className="ml-3 flex min-w-0 flex-col gap-1">
          <Typography.Text className="text-sm font-medium">
            {t(I18nKey.HOME$LLM_NOT_CONFIGURED_MESSAGE)}
          </Typography.Text>
          {offersFreeModel && (
            <span
              data-testid="home-free-model-status"
              role="status"
              className="break-words text-xs text-text-secondary"
            >
              {state === "failed" &&
                t(I18nKey.HOME$FREE_MODEL_FAILED, { error: error ?? "" })}
              {state === "downloading" &&
                t(I18nKey.HOME$FREE_MODEL_DOWNLOADING, {
                  percent: freeModel.percent,
                })}
              {state === "starting" && t(I18nKey.HOME$FREE_MODEL_STARTING)}
              {(state === "off" || state === "ready") &&
                t(I18nKey.HOME$FREE_MODEL_HINT)}
            </span>
          )}
        </div>
      </div>

      {/* Locked-to-Cloud blocks the Canvas LLM page (OHE-3457). */}
      {!isLockedToCloud && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {offersFreeModel && (
            <BrandButton
              testId="home-free-model-action"
              type="button"
              variant="primary"
              className="w-fit whitespace-nowrap"
              isDisabled={freeModel.working}
              onClick={freeModel.install}
            >
              {freeModel.downloadGigabytes
                ? t(I18nKey.HOME$FREE_MODEL_ACTION_WITH_SIZE, {
                    size: freeModel.downloadGigabytes,
                  })
                : t(I18nKey.HOME$FREE_MODEL_ACTION)}
            </BrandButton>
          )}
          <BrandButton
            testId="home-llm-not-configured-action"
            type="button"
            variant={offersFreeModel ? "secondary" : "primary"}
            className="w-fit whitespace-nowrap"
            onClick={() => navigate("/settings/llm")}
          >
            {t(I18nKey.HOME$LLM_NOT_CONFIGURED_ACTION)}
          </BrandButton>
        </div>
      )}
    </div>
  );
}
