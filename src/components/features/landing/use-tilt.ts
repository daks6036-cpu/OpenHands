import { useCallback, useRef, type PointerEvent } from "react";

export interface TiltAngles {
  /** Degrees around the horizontal axis. Positive tips the top edge away. */
  x: number;
  /** Degrees around the vertical axis. */
  y: number;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * The tilt that points a card at the pointer. The centre of the card is flat,
 * and each edge tips by at most `maxDeg`.
 */
export function tiltFor(
  box: Box,
  clientX: number,
  clientY: number,
  maxDeg = 8,
): TiltAngles {
  if (box.width <= 0 || box.height <= 0) return { x: 0, y: 0 };
  const px = clamp((clientX - box.left) / box.width, 0, 1);
  const py = clamp((clientY - box.top) / box.height, 0, 1);
  return {
    x: Math.round((0.5 - py) * 2 * maxDeg * 10) / 10,
    y: Math.round((px - 0.5) * 2 * maxDeg * 10) / 10,
  };
}

/**
 * Writes the tilt and a light that follows the pointer into CSS variables, so
 * the element's own CSS does the motion.
 */
export function useTilt<T extends HTMLElement = HTMLDivElement>(maxDeg = 8) {
  const ref = useRef<T>(null);

  const setVars = useCallback((vars: Record<string, string>) => {
    const element = ref.current;
    if (!element) return;
    for (const [name, value] of Object.entries(vars)) {
      element.style.setProperty(name, value);
    }
  }, []);

  const onPointerMove = useCallback(
    (event: PointerEvent<T>) => {
      // Touch has no hover, so a finger would only make the card jump.
      if (event.pointerType === "touch") return;
      const element = ref.current;
      if (!element) return;
      const box = element.getBoundingClientRect();
      const angles = tiltFor(box, event.clientX, event.clientY, maxDeg);
      setVars({
        "--ec-tilt-x": `${angles.x}deg`,
        "--ec-tilt-y": `${angles.y}deg`,
        "--ec-spot-x": `${event.clientX - box.left}px`,
        "--ec-spot-y": `${event.clientY - box.top}px`,
      });
    },
    [maxDeg, setVars],
  );

  const onPointerLeave = useCallback(
    () => setVars({ "--ec-tilt-x": "0deg", "--ec-tilt-y": "0deg" }),
    [setVars],
  );

  return { ref, onPointerMove, onPointerLeave };
}

/** Where a pointer sits in the element, from -1 (left/top) to 1 (right/bottom). */
export function pointerOffset(
  box: Box,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  if (box.width <= 0 || box.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp(((clientX - box.left) / box.width) * 2 - 1, -1, 1),
    y: clamp(((clientY - box.top) / box.height) * 2 - 1, -1, 1),
  };
}
