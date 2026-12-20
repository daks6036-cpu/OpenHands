import { useEffect, useId, useState } from "react";
import { cn } from "#/utils/utils";

interface MascotProps {
  /** Rendered width in pixels. The height follows the square view box. */
  size?: number;
  className?: string;
  /** Hide the orbiting rings and ambient sparks for small placements. */
  simple?: boolean;
}

/**
 * Quibbit, the smartoai.agents mascot: a small always-awake robot that keeps the
 * lights on. Every motion is CSS driven and stops under reduced-motion. Click
 * him to trigger a happy boop bounce and a sparkle burst.
 */
export function Mascot({ size = 220, className, simple = false }: MascotProps) {
  const id = useId().replace(/:/g, "");
  const body = `ec-mascot-body-${id}`;
  const glow = `ec-mascot-glow-${id}`;
  const visor = `ec-mascot-visor-${id}`;
  const [boopKey, setBoopKey] = useState(0);
  const [booping, setBooping] = useState(false);

  useEffect(() => {
    if (!booping) return undefined;
    const timer = window.setTimeout(() => setBooping(false), 820);
    return () => window.clearTimeout(timer);
  }, [booping]);

  const boop = () => {
    setBoopKey((key) => key + 1);
    setBooping(true);
  };

  return (
    <svg
      viewBox="0 0 280 280"
      width={size}
      height={size}
      role="img"
      aria-label="Quibbit, the smartoai.agents mascot"
      data-testid="evercode-mascot"
      onPointerDown={boop}
      className={cn("ec-mascot shrink-0 overflow-visible", className)}
    >
      <defs>
        <linearGradient
          id={body}
          x1="56"
          y1="58"
          x2="224"
          y2="222"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#1f271d" />
          <stop offset="0.55" stopColor="#141a13" />
          <stop offset="1" stopColor="#0c100c" />
        </linearGradient>
        <radialGradient id={glow} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#d7ff3e" stopOpacity="0.35" />
          <stop offset="1" stopColor="#d7ff3e" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={visor}
          x1="78"
          y1="88"
          x2="202"
          y2="158"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#070a06" />
          <stop offset="1" stopColor="#0d140c" />
        </linearGradient>
      </defs>

      {!simple ? (
        <>
          <circle
            className="ec-mascot-aura"
            cx="140"
            cy="140"
            r="118"
            fill={`url(#${glow})`}
            opacity="0.55"
          />
          <circle
            className="ec-mascot-orbit"
            cx="140"
            cy="140"
            r="118"
            fill="none"
            stroke="rgba(215,255,62,0.28)"
            strokeWidth="1.4"
            strokeDasharray="4 10"
          />
          <circle
            className="ec-mascot-orbit-inner"
            cx="140"
            cy="140"
            r="96"
            fill="none"
            stroke="rgba(215,255,62,0.16)"
            strokeWidth="1"
            strokeDasharray="2 14"
          />
          <g className="ec-mascot-comet">
            <circle cx="140" cy="22" r="9" fill="#d7ff3e" opacity="0.18" />
            <circle cx="140" cy="22" r="4" fill="#d7ff3e" />
          </g>
          <circle
            className="ec-mascot-spark-1"
            cx="42"
            cy="84"
            r="5"
            fill="#d7ff3e"
          />
          <circle
            className="ec-mascot-spark-2"
            cx="238"
            cy="72"
            r="4"
            fill="#ff7a45"
          />
          <circle
            className="ec-mascot-spark-3"
            cx="246"
            cy="176"
            r="3.5"
            fill="#d7ff3e"
          />
          <circle
            className="ec-mascot-spark-2"
            cx="34"
            cy="190"
            r="3"
            fill="#ff7a45"
          />
        </>
      ) : null}

      <ellipse
        className="ec-mascot-shadow"
        cx="140"
        cy="262"
        rx="64"
        ry="9"
        fill="#000"
        opacity="0.45"
      />

      <g className={cn("ec-mascot-float", booping && "ec-mascot-boop")}>
        <g className="ec-mascot-tilt">
          {/* Antenna */}
          <line
            x1="140"
            y1="60"
            x2="140"
            y2="36"
            stroke="#d7ff3e"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.85"
          />
          <circle
            className="ec-mascot-antenna"
            cx="140"
            cy="26"
            r="12"
            fill="none"
            stroke="rgba(215,255,62,0.5)"
            strokeWidth="2"
          />
          <circle
            className="ec-mascot-bulb"
            cx="140"
            cy="26"
            r="6.5"
            fill="#d7ff3e"
          />

          {/* Side fins that twitch */}
          <g className="ec-mascot-fin-left">
            <rect
              x="36"
              y="116"
              width="24"
              height="50"
              rx="12"
              fill={`url(#${body})`}
              stroke="rgba(242,239,231,0.14)"
              strokeWidth="1.5"
            />
            <rect
              x="43"
              y="128"
              width="4"
              height="26"
              rx="2"
              fill="#d7ff3e"
              opacity="0.55"
            />
          </g>
          <g className="ec-mascot-fin-right">
            <rect
              x="220"
              y="116"
              width="24"
              height="50"
              rx="12"
              fill={`url(#${body})`}
              stroke="rgba(242,239,231,0.14)"
              strokeWidth="1.5"
            />
            <rect
              x="233"
              y="128"
              width="4"
              height="26"
              rx="2"
              fill="#d7ff3e"
              opacity="0.55"
            />
          </g>

          {/* Waving arm, left side of the drawing */}
          <g className="ec-mascot-arm-wave">
            <path
              d="M66 152 C46 144 32 132 26 118"
              fill="none"
              stroke="#2a3327"
              strokeWidth="11"
              strokeLinecap="round"
            />
            <circle cx="24" cy="114" r="9" fill="#d7ff3e" />
            <circle cx="21" cy="111" r="3" fill="#f2efe7" opacity="0.8" />
          </g>

          {/* Motion lines next to the waving hand */}
          <g
            className="ec-mascot-wave-lines"
            fill="none"
            stroke="#d7ff3e"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.6"
          >
            <path d="M12 98 C9 104 9 110 11 116" />
            <path d="M5 94 C1 102 1 110 3 118" />
          </g>

          {/* Body */}
          <rect
            x="56"
            y="58"
            width="168"
            height="164"
            rx="56"
            fill={`url(#${body})`}
            stroke="rgba(215,255,62,0.45)"
            strokeWidth="1.6"
          />
          <path
            d="M84 72 C112 62 168 62 196 72"
            fill="none"
            stroke="rgba(242,239,231,0.18)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />

          {/* Visor face */}
          <rect
            x="78"
            y="88"
            width="124"
            height="72"
            rx="28"
            fill={`url(#${visor})`}
            stroke="rgba(215,255,62,0.38)"
            strokeWidth="1.4"
          />
          <rect
            className="ec-mascot-scan"
            x="90"
            y="96"
            width="100"
            height="2.5"
            rx="1.25"
            fill="#d7ff3e"
            opacity="0.22"
          />

          {/* Brows */}
          <path
            className="ec-mascot-brow-left"
            d="M103 100 Q116 95 129 100"
            fill="none"
            stroke="rgba(215,255,62,0.55)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            className="ec-mascot-brow-right"
            d="M151 100 Q164 95 177 100"
            fill="none"
            stroke="rgba(215,255,62,0.55)"
            strokeWidth="3"
            strokeLinecap="round"
          />

          {/* Eyes that look around and blink */}
          <g className="ec-mascot-look">
            <ellipse
              className="ec-mascot-eye-glow"
              cx="116"
              cy="122"
              rx="19"
              ry="21"
              fill="#d7ff3e"
              opacity="0.12"
            />
            <ellipse
              className="ec-mascot-eye-glow"
              cx="164"
              cy="122"
              rx="19"
              ry="21"
              fill="#d7ff3e"
              opacity="0.12"
            />
            <g className="ec-mascot-eye">
              <ellipse cx="116" cy="122" rx="13" ry="15" fill="#d7ff3e" />
              <ellipse cx="119" cy="125" rx="6.5" ry="8.5" fill="#0a0b0a" />
              <circle cx="111" cy="115" r="3.4" fill="#ffffff" opacity="0.9" />
            </g>
            <g className="ec-mascot-eye ec-mascot-eye-right">
              <ellipse cx="164" cy="122" rx="13" ry="15" fill="#d7ff3e" />
              <ellipse cx="167" cy="125" rx="6.5" ry="8.5" fill="#0a0b0a" />
              <circle cx="159" cy="115" r="3.4" fill="#ffffff" opacity="0.9" />
            </g>
          </g>

          <circle
            className="ec-mascot-cheek"
            cx="92"
            cy="150"
            r="6.5"
            fill="#ff7a45"
            opacity="0.25"
          />
          <circle
            className="ec-mascot-cheek"
            cx="188"
            cy="150"
            r="6.5"
            fill="#ff7a45"
            opacity="0.25"
          />
          <path
            className="ec-mascot-smile"
            d="M127 147 Q140 156 153 147"
            fill="none"
            stroke="#d7ff3e"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.9"
          />

          {/* Chest panel with a terminal prompt */}
          <rect
            x="98"
            y="178"
            width="84"
            height="30"
            rx="13"
            fill="#0a0d09"
            stroke="rgba(242,239,231,0.12)"
            strokeWidth="1.2"
          />
          <path
            d="M113 188 l5 5 -5 5"
            fill="none"
            stroke="#d7ff3e"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            className="ec-mascot-type"
            x="124"
            y="194"
            width="16"
            height="2.4"
            rx="1.2"
            fill="#d7ff3e"
          />
          <rect
            className="ec-mascot-cursor"
            x="143"
            y="190"
            width="2.6"
            height="9"
            rx="1.3"
            fill="#f2efe7"
          />
          <circle
            className="ec-mascot-led ec-mascot-led-1"
            cx="165"
            cy="193"
            r="2.6"
            fill="#39d98a"
          />
          <circle
            className="ec-mascot-led ec-mascot-led-2"
            cx="157"
            cy="193"
            r="2.6"
            fill="#d7ff3e"
          />
          <circle
            className="ec-mascot-led ec-mascot-led-3"
            cx="149"
            cy="193"
            r="2.6"
            fill="#ff7a45"
          />

          {/* Right arm typing on a small laptop */}
          <g className="ec-mascot-type-arm">
            <path
              d="M216 158 C234 164 240 178 232 190"
              fill="none"
              stroke="#2a3327"
              strokeWidth="11"
              strokeLinecap="round"
            />
            <rect
              x="208"
              y="182"
              width="50"
              height="32"
              rx="6"
              fill="#0f140e"
              stroke="rgba(215,255,62,0.4)"
              strokeWidth="1.4"
            />
            <rect
              className="ec-mascot-code-1"
              x="215"
              y="189"
              width="24"
              height="2.5"
              rx="1.25"
              fill="#d7ff3e"
              opacity="0.75"
            />
            <rect
              className="ec-mascot-code-2"
              x="215"
              y="195"
              width="34"
              height="2.5"
              rx="1.25"
              fill="#a8a89e"
              opacity="0.55"
            />
            <rect
              className="ec-mascot-code-3"
              x="215"
              y="201"
              width="18"
              height="2.5"
              rx="1.25"
              fill="#ff7a45"
              opacity="0.8"
            />
          </g>
        </g>
      </g>

      {boopKey > 0 ? (
        <g key={boopKey} className="ec-mascot-burst" aria-hidden="true">
          <circle
            cx="140"
            cy="140"
            r="100"
            fill="none"
            stroke="#d7ff3e"
            strokeWidth="3"
            opacity="0.6"
          />
          <path
            d="M36 48 l6 -12 6 12 12 6 -12 6 -6 12 -6 -12 -12 -6z"
            fill="#d7ff3e"
          />
          <path
            d="M232 40 l5 -10 5 10 10 5 -10 5 -5 10 -5 -10 -10 -5z"
            fill="#ff7a45"
          />
          <path
            d="M240 210 l4 -8 4 8 8 4 -8 4 -4 8 -4 -8 -8 -4z"
            fill="#d7ff3e"
          />
          <path
            d="M32 214 l4 -8 4 8 8 4 -8 4 -4 8 -4 -8 -8 -4z"
            fill="#ff7a45"
          />
        </g>
      ) : null}
      {booping && (
        <g key={boopKey} className="ec-mascot-hop">
          <circle
            cx="140"
            cy="172"
            r="30"
            fill="none"
            stroke="rgba(242,239,231,0.2)"
          />
          <circle
            cx="140"
            cy="140"
            r="112"
            fill="none"
            stroke="rgba(215,255,62,0.28)"
          />
        </g>
      )}
    </svg>
  );
}
