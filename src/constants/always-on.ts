/** The page where 24/7 agents are started, watched and stopped. */
export const ALWAYS_ON_PATH = "/agents/always-on";

/** Choices of the home page, in minutes. The page above takes any number. */
export const ALWAYS_ON_INTERVALS = [
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 h" },
  { minutes: 360, label: "6 h" },
  { minutes: 1440, label: "24 h" },
] as const;

export const ALWAYS_ON_DEFAULT_INTERVAL = 30;
