import { ExternalLink, Scale } from "lucide-react";

export const OPENHANDS_REPO_URL = "https://github.com/OpenHands/OpenHands";
export const OPENHANDS_LICENSE_URL =
  "https://github.com/OpenHands/OpenHands/blob/main/LICENSE";

/**
 * The open foundation credit. smartoai.agents is built on the MIT-licensed OpenHands
 * project, so this block names it and links to the source and the license.
 */
export function FoundationCredit({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <section
      data-testid="foundation-credit"
      aria-label="Open foundation"
      className={`ec-credit relative overflow-hidden rounded-xl border border-[color:var(--ec-line)] bg-black/25 ${
        compact ? "px-4 py-3" : "px-5 py-4"
      } ${className}`}
    >
      <div className="flex items-center gap-2">
        <Scale
          className="size-3.5 text-[color:var(--ec-acid)]"
          aria-hidden="true"
        />
        <p className="ec-label !text-[color:var(--ec-bone-dim)]">
          Open foundation
        </p>
        <span className="ec-chip ml-auto !px-2 !py-0.5 text-[10px]">MIT</span>
      </div>
      <p className="mt-2 text-[12.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
        {compact ? (
          <>
            smartoai.agents is built on the OpenHands project under the{" "}
            <a
              href={OPENHANDS_LICENSE_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="foundation-license-link"
              className="text-[color:var(--ec-bone)] underline decoration-[color:var(--ec-line-strong)] underline-offset-2 hover:decoration-[color:var(--ec-acid)]"
            >
              MIT License
            </a>
            .
          </>
        ) : (
          <>
            smartoai.agents stands on the OpenHands project. OpenHands is free
            software released under the MIT License; this site keeps the
            open-source foundation and adds the always-on agent layer on top of
            it.
          </>
        )}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
        <a
          href={OPENHANDS_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="foundation-repo-link"
          className="ec-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.08em] text-[color:var(--ec-acid)] hover:underline"
        >
          OpenHands repository
          <ExternalLink className="size-3" aria-hidden="true" />
        </a>
        {!compact ? (
          <a
            href={OPENHANDS_LICENSE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="ec-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.08em] text-[color:var(--ec-bone-dim)] hover:text-[color:var(--ec-bone)]"
          >
            License text
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </section>
  );
}
