import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listLoops,
  startLoop,
  stopLoop,
  type StandingLoop,
} from "#/utils/control-plane";

const STANDING_LOOPS_QUERY_KEY = ["standing-loops"];

const NO_LOOPS: StandingLoop[] = [];

/** A run that is due is being started, which takes the server a moment. */
function withDueRun(loop: StandingLoop): StandingLoop {
  const isDue =
    Boolean(loop.nextRunAt) && Date.parse(loop.nextRunAt ?? "") <= Date.now();
  return { ...loop, running: loop.running || isDue };
}

/**
 * The 24/7 agents of this account. They run in the server, so the list is
 * polled. `isAvailable` is false where the app runs without the control plane
 * (`npm run serve:real` has it), and then nothing can work around the clock.
 */
export function useStandingLoops() {
  const queryClient = useQueryClient();
  const { data, isSuccess } = useQuery({
    queryKey: STANDING_LOOPS_QUERY_KEY,
    queryFn: async () => {
      const { loops } = await listLoops();
      if (!Array.isArray(loops)) throw new Error("Not a control plane.");
      return loops.map(withDueRun);
    },
    retry: false,
    refetchInterval: (query) => {
      if (query.state.status === "error") return false;
      // A run that just started has no link to its conversation yet.
      return query.state.data?.some((loop) => loop.running) ? 5_000 : 15_000;
    },
    meta: { disableToast: true },
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: STANDING_LOOPS_QUERY_KEY });
  const { mutateAsync: start, isPending: isStarting } = useMutation({
    mutationFn: startLoop,
    onSuccess: refresh,
    meta: { disableToast: true },
  });
  const {
    mutate: stop,
    variables,
    isPending,
  } = useMutation({
    mutationFn: stopLoop,
    onSettled: refresh,
  });

  return {
    loops: data ?? NO_LOOPS,
    isAvailable: isSuccess,
    start,
    isStarting,
    stop,
    stoppingId: isPending ? variables : null,
  };
}
