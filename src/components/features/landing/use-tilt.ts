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

/** Writes the tilt into CSS variables, so the element's own CSS does the motion. */
export function useTilt<T extends HTMLElement = HTMLDivElement>(maxDeg = 8) {
  const ref = useRef<T>(null);

  const setTilt = useCallback((x: number, y: number) => {
    const element = ref.current;
    if (!element) return;
    element.style.setProperty("--ec-tilt-x", `${x}deg`);
    element.style.setProperty("--ec-tilt-y", `${y}deg`);
  }, []);

  const onPointerMove = useCallback(
    (event: PointerEvent<T>) => {
      // Touch has no hover, so a finger would only make the card jump.
      if (event.pointerType === "touch") return;
      const element = ref.current;
      if (!element) return;
      const angles = tiltFor(
        element.getBoundingClientRect(),
        event.clientX,
        event.clientY,
        maxDeg,
      );
      setTilt(angles.x, angles.y);
    },
    [maxDeg, setTilt],
  );

  const onPointerLeave = useCallback(() => setTilt(0, 0), [setTilt]);

  return { ref, onPointerMove, onPointerLeave };
}
