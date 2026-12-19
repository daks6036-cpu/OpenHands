import React from "react";
import { AxiosError } from "axios";
import { Check, Download, Loader2, Sparkles } from "lucide-react";
import { BrandButton } from "#/components/features/settings/brand-button";
import { useAddMcpServer } from "#/hooks/mutation/use-add-mcp-server";
import type { MCPServerConfig } from "#/types/mcp-server";
import {
  getBundledConnectors,
  type BundledConnector,
} from "#/utils/bundled-connectors";
import { retrieveAxiosErrorMessage } from "#/utils/retrieve-axios-error-message";
import { cn } from "#/utils/utils";
import { extensionModuleCardSurfaceClassName } from "#/utils/extension-module-card-classes";

interface BundledConnectorsSectionProps {
  /** Names of the servers that are already configured. */
  installedNames: Set<string>;
}

function tagsFor(connector: BundledConnector): string[] {
  return (connector.tags ?? []).slice(0, 4);
}

/**
 * One-click install for the keyless connectors that ship with this server.
 * Several can be added together, and every added connector is handed to the
 * agent on the next conversation with all of its tools.
 */
export function BundledConnectorsSection({
  installedNames,
}: BundledConnectorsSectionProps) {
  const connectors = React.useMemo(() => getBundledConnectors(), []);
  const { mutateAsync: addMcpServer } = useAddMcpServer();
  const [added, setAdded] = React.useState<Set<string>>(() => new Set());
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [isAddingAll, setIsAddingAll] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const isInstalled = (connector: BundledConnector) =>
    installedNames.has(connector.name) || added.has(connector.key);
  const missing = connectors.filter((connector) => !isInstalled(connector));

  if (connectors.length === 0) return null;

  const toServer = (connector: BundledConnector): MCPServerConfig => ({
    id: "",
    type: "stdio",
    name: connector.name,
    command: connector.command,
    args: [...connector.args],
  });

  const addOne = async (connector: BundledConnector) => {
    await addMcpServer(toServer(connector));
    setAdded((previous) => new Set(previous).add(connector.key));
  };

  const handleAddAll = async () => {
    setError(null);
    setIsAddingAll(true);
    const failures: string[] = [];
    for (const connector of missing) {
      setBusyKey(connector.key);
      try {
        await addOne(connector);
      } catch (caught) {
        const message = retrieveAxiosErrorMessage(caught as AxiosError);
        failures.push(`${connector.name}: ${message || "could not be added"}`);
      }
    }
    setBusyKey(null);
    setIsAddingAll(false);
    if (failures.length > 0) setError(failures.join(" "));
  };

  const handleAdd = async (connector: BundledConnector) => {
    setError(null);
    setBusyKey(connector.key);
    try {
      await addOne(connector);
    } catch (caught) {
      const message = retrieveAxiosErrorMessage(caught as AxiosError);
      setError(`${connector.name}: ${message || "could not be added"}`);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section
      data-testid="mcp-bundled-section"
      className="flex flex-col gap-3 rounded-xl border border-border bg-base-secondary/60 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Sparkles className="h-4 w-4 text-tertiary-light" aria-hidden />
            Bundled connectors
          </h2>
          <p className="mt-1 text-xs text-tertiary-light">
            Keyless connectors that run on this server. Add several at once —
            the agent gets every tool from every connector.
          </p>
        </div>
        {missing.length > 0 ? (
          <BrandButton
            type="button"
            variant="primary"
            testId="mcp-bundled-add-all"
            isDisabled={isAddingAll || busyKey !== null}
            onClick={() => void handleAddAll()}
          >
            {isAddingAll
              ? "Adding…"
              : `Add all ${missing.length > 1 ? `(${missing.length})` : ""}`.trim()}
          </BrandButton>
        ) : (
          <span className="flex items-center gap-1.5 text-xs font-medium text-feedback-success">
            <Check className="h-4 w-4" aria-hidden />
            All added
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {connectors.map((connector) => {
          const installed = isInstalled(connector);
          const busy = busyKey === connector.key;
          return (
            <div
              key={connector.key}
              data-testid={`mcp-bundled-${connector.key}`}
              className={cn(
                "flex flex-col gap-2 p-3",
                extensionModuleCardSurfaceClassName,
                installed && "opacity-70",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-foreground">
                    {connector.name}
                  </h3>
                  <p className="mt-0.5 text-xs leading-relaxed text-tertiary-light">
                    {connector.description}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={
                    installed
                      ? `${connector.name} added`
                      : `Add ${connector.name}`
                  }
                  data-testid={`mcp-bundled-add-${connector.key}`}
                  disabled={installed || isAddingAll || busyKey !== null}
                  onClick={() => void handleAdd(connector)}
                  className={cn(
                    "flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium",
                    installed
                      ? "cursor-default text-feedback-success"
                      : "cursor-pointer text-foreground hover:border-contrast/40 hover:bg-tertiary",
                    "disabled:cursor-not-allowed disabled:opacity-60",
                  )}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : installed ? (
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <Download className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {installed ? "Added" : busy ? "Adding" : "Add"}
                </button>
              </div>
              {tagsFor(connector).length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {tagsFor(connector).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-border px-2 py-0.5 text-[11px] text-tertiary-light"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {error ? (
        <p className="text-xs text-feedback-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
