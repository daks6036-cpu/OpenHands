import { PrefetchPageLinks, useLocation } from "react-router";
import { FeedbackButton } from "#/components/features/feedback/feedback-button";
import { HomeChatLauncher } from "#/components/features/home/home-chat-launcher";
import { HomeOverview } from "#/components/features/home/home-overview";
import { useStandingLoops } from "#/hooks/use-standing-loops";
import { LlmNotConfiguredBanner } from "#/components/features/home/llm-not-configured-banner";
import { RatingSummaryBlock } from "#/components/features/home/rating-summary";
import { FoundationCredit } from "#/components/shared/brand/attribution";
import {
  isOnboardingPreviewActive,
  OnboardingHost,
} from "#/components/features/onboarding";

<PrefetchPageLinks page="/conversations/:conversationId" />;

function HomeScreen() {
  const location = useLocation();
  const isPreview = isOnboardingPreviewActive(location.search);
  const { loops } = useStandingLoops();

  const scrollToComposer = () => {
    document
      .getElementById("home-composer")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div
      data-testid="home-screen"
      className="custom-scrollbar-always home-ambient h-full overflow-y-auto px-4 md:px-0 lg:px-10.5"
    >
      <div className="hidden justify-end pt-3 md:flex">
        <FeedbackButton />
      </div>
      <div className="md:px-4 lg:px-0">
        <LlmNotConfiguredBanner />
      </div>

      <HomeOverview loops={loops} onStartTask={scrollToComposer} />

      <div id="home-composer">
        <HomeChatLauncher />
      </div>

      <footer className="mx-auto flex w-full max-w-200 flex-col gap-4 pb-10 md:px-4">
        <RatingSummaryBlock compact />
        <FoundationCredit compact />
      </footer>

      {!isPreview ? <OnboardingHost /> : null}
    </div>
  );
}

export default HomeScreen;
