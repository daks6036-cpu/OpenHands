import type { AgentServerUICssVariableName } from "#/styles/agent-server-ui-style-scope";
import type { ColorThemeDefinition } from "../types";

// The look of the landing page (`src/styles/brand.css`) for the whole app:
// graphite panels on near-black, bone type and one acid accent. The colors are
// the `--ec-*` values of that file, so both sides of the sign-in match.

const SMARTOAI_SCALE = {
  "--cool-grey-50": "#f7f5ee",
  "--cool-grey-100": "#f2efe7",
  "--cool-grey-200": "#dcdad0",
  "--cool-grey-300": "#c2c1b6",
  "--cool-grey-400": "#a8a89e",
  "--cool-grey-500": "#7f8277",
  "--cool-grey-600": "#565b51",
  "--cool-grey-700": "#333932",
  "--cool-grey-800": "#232823",
  "--cool-grey-900": "#191d19",
  "--cool-grey-925": "#141714",
  "--cool-grey-950": "#0a0b0a",
  "--cool-grey-975": "#050605",
};

// HSL channels of the same greys, plus the acid and status colors.
// prettier-ignore
const HSL = {
  50:  "46.67 36.00% 95.10%", // #f7f5ee
  100: "43.64 29.73% 92.75%", // #f2efe7
  200: "50.00 14.63% 83.92%", // #dcdad0
  300: "55.00 8.96% 73.73%", // #c2c1b6
  400: "60.00 5.43% 63.92%", // #a8a89e
  500: "76.36 4.42% 48.82%", // #7f8277
  600: "90.00 5.81% 33.73%", // #565b51
  700: "111.43 6.54% 20.98%", // #333932
  800: "120.00 6.67% 14.71%", // #232823
  850: "120.00 6.25% 12.55%", // #1e221e
  900: "120.00 7.41% 10.59%", // #191d19
  925: "120.00 6.98% 8.43%", // #141714
  950: "120.00 4.76% 4.12%", // #0a0b0a
  975: "120.00 9.09% 2.16%", // #050605
  acid:"72.44 100.00% 62.16%", // #d7ff3e
  ok:  "150.38 67.80% 53.73%", // #39d98a
  warn:"40.00 100.00% 70.00%", // #ffcc66
  bad: "4.20 100.00% 71.96%", // #ff7a70
};

const SMARTOAI_HEROUI = {
  "--heroui-background": HSL[950],
  "--heroui-background-foreground": HSL[50],
  "--heroui-foreground-50": HSL[975],
  "--heroui-foreground-100": HSL[950],
  "--heroui-foreground-200": HSL[900],
  "--heroui-foreground-300": HSL[850],
  "--heroui-foreground-400": HSL[800],
  "--heroui-foreground-500": HSL[700],
  "--heroui-foreground-600": HSL[600],
  "--heroui-foreground-700": HSL[500],
  "--heroui-foreground-800": HSL[400],
  "--heroui-foreground-900": HSL[300],
  "--heroui-foreground": HSL[300],
  "--heroui-content1": HSL[900],
  "--heroui-content1-foreground": HSL[100],
  "--heroui-content2": HSL[850],
  "--heroui-content2-foreground": HSL[200],
  "--heroui-content3": HSL[800],
  "--heroui-content3-foreground": HSL[300],
  "--heroui-content4": HSL[700],
  "--heroui-content4-foreground": HSL[400],
  "--heroui-default-50": HSL[975],
  "--heroui-default-100": HSL[950],
  "--heroui-default-200": HSL[900],
  "--heroui-default-300": HSL[850],
  "--heroui-default-400": HSL[800],
  "--heroui-default-500": HSL[700],
  "--heroui-default-600": HSL[600],
  "--heroui-default-700": HSL[500],
  "--heroui-default-800": HSL[400],
  "--heroui-default-900": HSL[300],
  "--heroui-default-foreground": HSL[50],
  "--heroui-default": HSL[800],
  "--heroui-primary": HSL.acid,
  "--heroui-primary-foreground": HSL[950],
  "--heroui-focus": HSL.acid,
  "--heroui-success": HSL.ok,
  "--heroui-success-foreground": HSL[950],
  "--heroui-warning": HSL.warn,
  "--heroui-warning-foreground": HSL[950],
  "--heroui-danger": HSL.bad,
  "--heroui-danger-foreground": HSL[950],
  "--heroui-divider": HSL[700],
};

const SMARTOAI_TOKENS: Partial<Record<AgentServerUICssVariableName, string>> = {
  "--oh-color-primary": "#d7ff3e",
  "--oh-color-logo": "#d7ff3e",
  "--oh-color-danger": "#ff7a70",
  "--oh-color-success": "#39d98a",
  "--oh-contrast": "#f7f5ee",
  "--oh-contrast-foreground": "#0a0b0a",
  "--oh-modal-title-foreground": "#f7f5ee",
  "--oh-modal-description-foreground": "#a8a89e",
  "--oh-font-heading":
    '"Outfit", "SF Pro Display", -apple-system, "Segoe UI", sans-serif',
  "--oh-text-dim": "#8b8e83",
  "--oh-accent": "#d7ff3e",
  "--oh-accent-foreground": "#142000",
  "--oh-success": "#39d98a",
  "--oh-warning": "#ffcc66",
  "--oh-feedback-warning": "#ffcc66",
  "--oh-danger": "#ff7a70",
  "--oh-danger-foreground": "#0a0b0a",
  // Selected rows carry a little of the acid light, as on the landing page.
  "--oh-interactive-active": "#1f2413",
  "--oh-interactive-selected": "#2f371a",
  "--oh-separator": "rgba(242, 239, 231, 0.14)",
  "--oh-focus": "#d7ff3e",
  "--oh-status-success": "#39d98a",
  "--oh-status-error": "#ff7a70",
  "--oh-link": "#d7ff3e",
  "--oh-info": "#6fd9c4",
  "--oh-canvas-update": "#d7ff3e",
  "--oh-canvas-update-surface": "#2a3210",
};

/** The default palette: the landing page look for every page of the app. */
export const smartoai: ColorThemeDefinition = {
  label: "smartoai.agents",
  appearance: "dark",
  scale: SMARTOAI_SCALE,
  heroui: SMARTOAI_HEROUI,
  tokens: SMARTOAI_TOKENS,
};
