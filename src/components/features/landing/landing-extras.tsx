import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { pointerOffset } from "./use-tilt";

/* ── Count up ─────────────────────────────────────────────────────────────── */

/** The value of a count-up `progress` of 0..1, with an ease-out curve. */
export function countValue(target: number, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  const eased = 1 - Math.pow(1 - p, 3);
  return Math.round(target * eased);
}

/** Counts from 0 to `to` the first time it scrolls into view. */
export function CountUp({
  to,
  durationMs = 1400,
  suffix = "",
}: {
  to: number;
  durationMs?: number;
  suffix?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState(to);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reduce?.matches || typeof IntersectionObserver === "undefined") return;
    const element = ref.current;
    if (!element) return;
    setValue(0);
    let frame = 0;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        const started = performance.now();
        const tick = (now: number) => {
          const progress = (now - started) / durationMs;
          setValue(countValue(to, progress));
          if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [to, durationMs]);

  return (
    <span ref={ref}>
      {value}
      {suffix}
    </span>
  );
}

/* ── Magnetic ─────────────────────────────────────────────────────────────── */

/** The shift a magnetic element takes toward the pointer, in pixels. */
export function magneticShift(
  box: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  maxPx = 7,
): { x: number; y: number } {
  const offset = pointerOffset(box, clientX, clientY);
  return {
    x: Math.round(offset.x * maxPx * 10) / 10,
    y: Math.round(offset.y * maxPx * 10) / 10,
  };
}

/** Pulls its child a little toward the pointer. Used on the main buttons. */
export function Magnetic({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);

  const onPointerMove = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "touch") return;
    const element = ref.current;
    if (!element) return;
    const shift = magneticShift(
      element.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    element.style.transform = `translate3d(${shift.x}px, ${shift.y}px, 0)`;
  };

  const onPointerLeave = () => {
    if (ref.current) ref.current.style.transform = "";
  };

  return (
    <span
      ref={ref}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className="ec-magnetic inline-flex"
    >
      {children}
    </span>
  );
}

/* ── Words ────────────────────────────────────────────────────────────────── */

/** Splits text into words that rise in one after another. */
export function Words({
  text,
  base = 0,
  stepMs = 70,
}: {
  text: string;
  base?: number;
  stepMs?: number;
}) {
  const words = text.split(" ");
  return (
    <>
      {words.map((word, index) => (
        <span
          key={`${index}-${word}`}
          className="ec-word"
          style={
            {
              "--ec-word-delay": `${(base + index) * stepMs}ms`,
            } as CSSProperties
          }
        >
          {word}
          {index < words.length - 1 ? " " : ""}
        </span>
      ))}
    </>
  );
}

/* ── Active section ───────────────────────────────────────────────────────── */

/** The id of the section that is most in view, or null before any is. */
export function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const key = ids.join("|");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const elements = key
      .split("|")
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null);
    if (elements.length === 0) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting);
        if (visible.length === 0) return;
        const top = visible.reduce((a, b) =>
          a.boundingClientRect.top <= b.boundingClientRect.top ? a : b,
        );
        setActive(top.target.id);
      },
      { rootMargin: "-35% 0px -55% 0px" },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [key]);

  return active;
}
