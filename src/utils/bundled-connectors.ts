/**
 * Bundled connectors that run on the local server without API keys.
 *
 * The server that serves the app injects them into index.html, because only
 * it knows the absolute path of each script. When nothing is injected (a
 * plain static build, the desktop app, a remote host) the list is empty and
 * the section is not shown at all.
 */
export interface BundledConnector {
  /** Stable id, also used as the MCP settings key. */
  key: string;
  name: string;
  description: string;
  /** Command that starts the connector. */
  command: string;
  /** Absolute script path and any fixed arguments. */
  args: string[];
  /** Short labels for what the connector can do. */
  tags?: string[];
}

declare global {
  interface Window {
    __BUNDLED_CONNECTORS__?: unknown;
  }
}

function isBundledConnector(value: unknown): value is BundledConnector {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.key === "string" &&
    candidate.key.length > 0 &&
    typeof candidate.name === "string" &&
    typeof candidate.command === "string" &&
    Array.isArray(candidate.args) &&
    candidate.args.every((arg) => typeof arg === "string")
  );
}

export function getBundledConnectors(): BundledConnector[] {
  if (typeof window === "undefined") return [];
  const injected = window.__BUNDLED_CONNECTORS__;
  if (!Array.isArray(injected)) return [];
  return injected.filter(isBundledConnector).map((entry) => ({
    ...entry,
    description: entry.description ?? "",
    tags: Array.isArray(entry.tags)
      ? entry.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
  }));
}
