import { useId } from "react";
import { cn } from "#/utils/utils";

interface BrandMarkProps {
  className?: string;
  /** Rendered width and height in pixels. */
  size?: number;
  /** Draw the badge only, without the surrounding tile. */
  bare?: boolean;
}

/**
 * smartoai.agents mark: a closed loop that never leaves an open end, drawn on a
 * solid tile. The loop is the "always on" promise; the cut corner is the
 * hand-off to whatever app the agent runs inside.
 */
export function BrandMark({ className, size = 28, bare }: BrandMarkProps) {
  const gradientId = useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="smartoai.agents"
      className={cn("shrink-0", className)}
    >
      {!bare ? (
        <path
          d="M7 1h18a6 6 0 0 1 6 6v14a4 4 0 0 1-4 4H9l-6 6V7a6 6 0 0 1 6-6Z"
          fill={`url(#${gradientId})`}
        />
      ) : null}
      <path
        d="M12.4 15.6c0-2.5 1.7-4.3 4-4.3 1.6 0 2.8.7 3.6 1.9l-1.6 1.2c-.5-.7-1.2-1.1-2-1.1-1.2 0-2.1.9-2.1 2.3s.9 2.3 2.1 2.3c.8 0 1.5-.4 2-1.1l1.6 1.2c-.8 1.2-2 1.9-3.6 1.9-2.3 0-4-1.8-4-4.3Z"
        fill={bare ? "currentColor" : "#0A0B0A"}
      />
      <path
        d="M22.2 11.5h-4.6v1.9h2.4c-.3.5-.7.9-1.2 1.2v1.7c1.9-.4 3.4-2 3.4-4.8Z"
        fill={bare ? "currentColor" : "#0A0B0A"}
        opacity={bare ? 0.75 : 0.85}
      />
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#D7FF3E" />
          <stop offset="1" stopColor="#A6E22E" />
        </linearGradient>
      </defs>
    </svg>
  );
}
