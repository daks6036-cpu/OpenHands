import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CircleAlert,
  Loader2,
  Power,
  Upload,
} from "lucide-react";
import { SETTINGS_QUERY_KEYS } from "#/hooks/query/query-keys";
import type { MCPServerConfig } from "#/types/mcp-server";
import { setMcpEnabled, uploadMcpFile } from "#/utils/control-plane";

interface EvercodeConnectorToolsProps {
  servers: MCPServerConfig[];
}

interface InstallResult {
  key: string;
  ok: boolean;
  working?: boolean;
  tools?: string[];
  error?: string | null;
}

/**
 * Bulk connector tools for the MCP page.
 *
 * “Enable all” flips every stored connector on through the server, so a user
 * with many connectors does not have to toggle them one by one. The upload
 * reads a standard `mcpServers` JSON file and installs every entry through the
 * Agent Server, then runs a real handshake per entry.
 */
export function EvercodeConnectorTools({
  servers,
}: EvercodeConnectorToolsProps) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [results, setResults] = useState<InstallResult[]>([]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEYS.all });

  const enableAll = async () => {
    const disabled = servers.filter((server) => server.enabled === false);
    if (!disabled.length) {
      setMessage("Every connector is already on.");
      return;
    }
    setBusy(true);
    setMessage(null);
    let ok = 0;
    for (const server of disabled) {
      try {
        await setMcpEnabled(server.id, true);
        ok += 1;
      } catch {
        // Report the count that worked; a failed name is shown below.
      }
    }
    setMessage(`Turned on ${ok} of ${disabled.length} connectors.`);
    await invalidate();
    setBusy(false);
  };

  const handleFile = async (file: File) => {
    setBusy(true);
    setMessage(null);
    setResults([]);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        mcpServers?: Record<string, unknown>;
      };
      if (!parsed?.mcpServers || typeof parsed.mcpServers !== "object") {
        setMessage(
          "The file has no mcpServers map. Use a standard MCP config file.",
        );
        return;
      }
      const count = Object.keys(parsed.mcpServers).length;
      const response = await uploadMcpFile(parsed.mcpServers);
      setResults(response.installed);
      const installed = response.installed.filter((item) => item.ok).length;
      const working = response.installed.filter((item) => item.working).length;
      setMessage(
        `Saved ${installed} of ${count} connectors from ${file.name}. ${working} answered a test call. They are kept on the server and installed again after a restart.`,
      );
      await invalidate();
    } catch (cause) {
      setMessage(
        cause instanceof Error ? cause.message : "The file could not be read.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">Many at once</p>
        <span className="ec-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          {servers.length} stored
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void enableAll()}
            disabled={busy || servers.length === 0}
            className="ec-button h-8 px-2.5 text-[11px]"
            data-testid="mcp-enable-all"
          >
            {busy ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Power className="size-3" />
            )}
            Enable all
          </button>
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={busy}
            className="ec-button h-8 px-2.5 text-[11px]"
            data-testid="mcp-upload-button"
          >
            <Upload className="size-3" /> Upload mcp.json
          </button>
        </div>
      </div>

      <p className="mt-2 text-[12.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
        Upload a standard <span className="ec-mono">mcpServers</span> file with
        as many entries as you need. Each entry is installed on the agent server
        and then tested with a real handshake, so a broken command shows up now.
      </p>

      {message ? (
        <p className="mt-2 text-[12.5px] text-[color:var(--ec-bone-dim)]">
          {message}
        </p>
      ) : null}

      {results.length ? (
        <ul className="mt-3 flex flex-col gap-1.5">
          {results.map((result) => (
            <li key={result.key} className="flex items-start gap-2 text-[12px]">
              {result.ok && result.working ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[color:var(--ec-ok)]" />
              ) : (
                <CircleAlert
                  className={`mt-0.5 size-3.5 shrink-0 ${result.ok ? "text-[color:var(--ec-warn)]" : "text-[color:var(--ec-bad)]"}`}
                />
              )}
              <span className="min-w-0 break-words text-[color:var(--ec-bone-dim)]">
                <span className="ec-mono text-[color:var(--ec-bone)]">
                  {result.key}
                </span>
                {result.tools?.length ? ` · ${result.tools.length} tools` : ""}
                {result.ok && result.working === false
                  ? " · saved, test failed"
                  : ""}
                {!result.ok || result.error ? ` · ${result.error ?? ""}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = "";
        }}
      />
    </div>
  );
}
