import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRefreshChatModel } from "#/hooks/use-refresh-chat-model";
import {
  getFreeModel,
  installFreeModel,
  type FreeModelStatus,
} from "#/utils/control-plane";

const FREE_MODEL_QUERY_KEY = ["free-model"];

const isWorking = (status: FreeModelStatus | null | undefined) =>
  status?.state === "downloading" || status?.state === "starting";

/**
 * The free model of this server: its progress, and `install`. `status` is null
 * where the app runs without the control plane (`npm run serve:real` has it).
 */
export function useFreeModel({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  const refreshChatModel = useRefreshChatModel();
  const { data: status = null } = useQuery({
    queryKey: FREE_MODEL_QUERY_KEY,
    queryFn: getFreeModel,
    enabled,
    retry: false,
    refetchInterval: (query) => (isWorking(query.state.data) ? 1500 : false),
    meta: { disableToast: true },
  });
  const { mutate: install, isPending } = useMutation({
    mutationFn: installFreeModel,
    onSuccess: (next) => queryClient.setQueryData(FREE_MODEL_QUERY_KEY, next),
  });

  const working = isWorking(status);
  // Not only after a download seen here: the user may have left the page.
  const isReady = status?.state === "ready";
  useEffect(() => {
    if (isReady) void refreshChatModel();
  }, [isReady, refreshChatModel]);

  const percent = status?.totalBytes
    ? Math.min(
        100,
        Math.floor((status.receivedBytes / status.totalBytes) * 100),
      )
    : 0;

  return {
    status,
    install: () => install(),
    working: working || isPending,
    percent,
    downloadGigabytes: status?.totalBytes
      ? (status.totalBytes / 1e9).toFixed(1)
      : null,
  };
}
