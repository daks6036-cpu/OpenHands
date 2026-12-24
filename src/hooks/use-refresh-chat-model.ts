import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import SettingsService from "#/api/settings-service/settings-service.api";
import {
  LLM_PROFILES_QUERY_KEYS,
  SETTINGS_QUERY_KEYS,
} from "#/hooks/query/query-keys";

/**
 * Read the model for chats again. The control plane can change it on the
 * server, and without this the app keeps saying that no model is set up.
 */
export function useRefreshChatModel() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    SettingsService.invalidateCache();
    await Promise.all(
      [LLM_PROFILES_QUERY_KEYS.all, SETTINGS_QUERY_KEYS.all].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  }, [queryClient]);
}
