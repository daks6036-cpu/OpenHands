import { BrandMark } from "#/components/shared/brand/brand-mark";
import { NavigationLink } from "#/components/shared/navigation-link";
import { cn } from "#/utils/utils";

const DEFAULT_LOGO_WIDTH = 46;
const DEFAULT_LOGO_HEIGHT = 30;

export type OpenHandsLogoButtonProps = {
  className?: string;
  /** Applied to the root `<svg>` (e.g. `max-w-none` so Tailwind preflight doesn’t clamp wide marks inside a narrow flex slot). */
  logoClassName?: string;
  logoWidth?: number;
  logoHeight?: number;
};

/**
 * The sidebar brand link. It renders the smartoai.agents mark and goes home.
 * The component keeps its historical name so library consumers and tests
 * keep working.
 */
export function OpenHandsLogoButton({
  className,
  logoClassName,
  logoWidth = DEFAULT_LOGO_WIDTH,
  logoHeight = DEFAULT_LOGO_HEIGHT,
}: OpenHandsLogoButtonProps = {}) {
  const size = Math.max(18, Math.min(logoWidth, logoHeight));

  return (
    <NavigationLink
      to="/conversations"
      aria-label="smartoai.agents home"
      className={cn(className)}
    >
      <BrandMark size={size} className={cn("shrink-0", logoClassName)} />
    </NavigationLink>
  );
}
