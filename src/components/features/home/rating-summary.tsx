import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { getRatings, type RatingSummary } from "#/utils/control-plane";

export const RATINGS_UPDATED_EVENT = "evercode:ratings-updated";

export function notifyRatingsUpdated(): void {
  window.dispatchEvent(new Event(RATINGS_UPDATED_EVENT));
}

function StarRow({ average, size = 14 }: { average: number; size?: number }) {
  const pct = Math.max(0, Math.min(100, (average / 5) * 100));
  return (
    <span
      className="relative inline-flex"
      role="img"
      aria-label={`${average} out of 5 stars`}
    >
      <span className="inline-flex gap-0.5 text-[color:var(--ec-bone-faint)]/50">
        {[0, 1, 2, 3, 4].map((index) => (
          <Star key={index} width={size} height={size} strokeWidth={1.5} />
        ))}
      </span>
      <span
        className="absolute inset-0 inline-flex gap-0.5 overflow-hidden text-[color:var(--ec-acid)] transition-[width] duration-700 ease-out"
        style={{ width: `${pct}%` }}
        aria-hidden="true"
      >
        {[0, 1, 2, 3, 4].map((index) => (
          <Star
            key={index}
            width={size}
            height={size}
            strokeWidth={1.5}
            fill="currentColor"
            className="shrink-0"
          />
        ))}
      </span>
    </span>
  );
}

/**
 * Real rating totals from the server. Shows zero until someone rates: the
 * count and the average come from stored ratings only.
 */
export function RatingSummaryBlock({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getRatings()
        .then((next) => {
          if (cancelled) return;
          setSummary(next);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    };
    load();
    window.addEventListener(RATINGS_UPDATED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(RATINGS_UPDATED_EVENT, load);
    };
  }, []);

  if (failed) return null;

  if (!summary) {
    return (
      <div
        className={`flex items-center gap-2 text-[12px] text-[color:var(--ec-bone-faint)] ${className}`}
        data-testid="rating-summary-loading"
      >
        <span className="ec-skeleton h-3 w-24 rounded" />
      </div>
    );
  }

  if (summary.count === 0) {
    return (
      <div
        data-testid="rating-summary"
        className={`flex items-center gap-2 text-[12px] text-[color:var(--ec-bone-dim)] ${className}`}
      >
        <Star size={13} className="text-[color:var(--ec-bone-faint)]" />
        <span>
          No ratings yet. Be the first to rate{" "}
          <span className="text-[color:var(--ec-bone)]">out of 5</span>.
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid="rating-summary"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[color:var(--ec-bone-dim)] ${className}`}
    >
      <span className="flex items-center gap-2">
        <StarRow average={summary.average} size={compact ? 13 : 15} />
        <span className="ec-mono text-[12.5px] font-semibold text-[color:var(--ec-bone)]">
          {summary.average.toFixed(1)} / 5
        </span>
      </span>
      <span className="ec-float-in">
        {summary.count} rating{summary.count === 1 ? "" : "s"}
        {compact ? "" : " from real users"}
      </span>
      {!compact ? (
        <span className="ec-mono hidden text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)] sm:inline">
          {summary.total} star{summary.total === 1 ? "" : "s"} given
        </span>
      ) : null}
    </div>
  );
}

export { StarRow };
