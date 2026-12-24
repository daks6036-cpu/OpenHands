/** The page where 24/7 agents are started, watched and stopped. */
export const ALWAYS_ON_PATH = "/agents/always-on";

/**
 * Choices of the home page, in minutes. The page above takes any number. The
 * time counts from the start of a run and runs never overlap, so one minute
 * means that the next run starts as soon as the last one ends.
 */
export const ALWAYS_ON_NONSTOP_INTERVAL = 1;
export const ALWAYS_ON_INTERVALS = [
  { minutes: ALWAYS_ON_NONSTOP_INTERVAL, label: null },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 h" },
  { minutes: 360, label: "6 h" },
  { minutes: 1440, label: "24 h" },
] as const;

export const ALWAYS_ON_DEFAULT_INTERVAL = 30;
