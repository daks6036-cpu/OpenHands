/**
 * Single source of truth for the product name and public copy. Pages should
 * read these instead of hard-coding a name, so a rebrand is one edit.
 */
export const BRAND = {
  name: "smartoai.agents",
  shortName: "SA",
  tagline: "The always-on agent team",
  promise: "It ships work while you sleep.",
  supportEmail: "hello@smartoai.agents",
  /** The mascot that greets visitors on the landing page. */
  mascotName: "Quibbit",
  // Where an embedded agent posts back when it is wired into another app.
  apiBasePath: "/api",
  // The open-source project this product is built on (MIT License).
  foundation: {
    name: "OpenHands",
    license: "MIT",
    repoUrl: "https://github.com/OpenHands/OpenHands",
    licenseUrl: "https://github.com/OpenHands/OpenHands/blob/main/LICENSE",
  },
} as const;

/** Turn a configured env value into a trimmed string, or null. */
export function readEnv(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
