const ITEMS = [
  "plans the work",
  "writes the code",
  "runs the tests",
  "reports the diff",
  "keeps going overnight",
  "never asks you to approve each step",
];

/**
 * A strip of what the agent does, scrolling sideways without end. The list is
 * written twice so the loop has no seam. The second copy is hidden from
 * assistive technology.
 */
export function LandingTicker() {
  return (
    <div
      className="ec-ticker relative mt-16 overflow-hidden border-y border-[color:var(--ec-line)] py-4"
      data-testid="landing-ticker"
    >
      <div className="ec-ticker-track ec-mono">
        {[0, 1].map((copy) => (
          <ul
            key={copy}
            aria-hidden={copy === 1 ? true : undefined}
            className="flex shrink-0 items-center"
          >
            {ITEMS.map((item) => (
              <li
                key={`${copy}-${item}`}
                className="flex items-center gap-4 pr-10 text-[13px] uppercase tracking-[0.14em] text-[color:var(--ec-bone-dim)]"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-[color:var(--ec-acid)]"
                />
                {item}
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}
