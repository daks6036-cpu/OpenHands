import { useEffect, useState } from "react";
import { useTilt } from "./use-tilt";

/** Example lines of a run. They are a picture of the flow, not a live log. */
const LINES = [
  "› read TODO.md",
  "› plan: 3 tasks, 2 can run in parallel",
  "› write src/api/routes.py",
  "✓ tests 14 of 14 passed",
  "› review the diff",
  "✓ report ready, nothing pushed yet",
];

/**
 * How many lines show at a moment. Lines appear one step at a time, the full
 * log holds for `holdMs`, then it starts again from nothing.
 */
export function visibleLineCount(
  elapsedMs: number,
  lineCount: number,
  stepMs: number,
  holdMs: number,
): number {
  if (lineCount <= 0 || stepMs <= 0) return 0;
  const cycle = lineCount * stepMs + holdMs;
  const within = ((elapsedMs % cycle) + cycle) % cycle;
  return Math.min(lineCount, Math.floor(within / stepMs));
}

/**
 * A 3D panel that leans with the pointer and plays out an example run. It is
 * decoration, so the text is hidden from assistive technology.
 */
export function HeroConsole() {
  const { ref, onPointerMove, onPointerLeave } = useTilt<HTMLDivElement>(7);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reduce?.matches) {
      setShown(LINES.length);
      return undefined;
    }
    const started = performance.now();
    const timer = window.setInterval(() => {
      setShown(
        visibleLineCount(performance.now() - started, LINES.length, 900, 2600),
      );
    }, 200);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      ref={ref}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className="ec-tilt ec-console relative w-full max-w-[460px] overflow-hidden rounded-2xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] shadow-2xl"
      data-testid="hero-console"
      aria-hidden="true"
    >
      <div className="flex items-center gap-2 border-b border-[color:var(--ec-line)] px-4 py-3">
        <span className="size-2.5 rounded-full bg-[#ff7a45]" />
        <span className="size-2.5 rounded-full bg-[#d7ff3e]" />
        <span className="size-2.5 rounded-full bg-[#8ef0b0]" />
        <span className="ec-mono ml-3 text-[11px] text-[color:var(--ec-bone-faint)]">
          example run · repo/app
        </span>
      </div>
      <ul className="ec-mono flex min-h-[210px] flex-col gap-2 px-4 py-4 text-[12.5px] text-[color:var(--ec-bone-dim)]">
        {LINES.map((line, index) => (
          <li
            key={line}
            className={index < shown ? "ec-console-line" : "opacity-0"}
          >
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}
