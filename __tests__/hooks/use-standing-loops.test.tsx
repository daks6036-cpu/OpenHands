import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStandingLoops } from "#/hooks/use-standing-loops";
import * as controlPlane from "#/utils/control-plane";

const loopAt = (id: string, offsetMs: number) =>
  ({
    id,
    running: false,
    nextRunAt: new Date(Date.now() + offsetMs).toISOString(),
  }) as controlPlane.StandingLoop;

function render() {
  const client = new QueryClient();
  return renderHook(() => useStandingLoops(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  }).result;
}

describe("useStandingLoops", () => {
  afterEach(() => vi.restoreAllMocks());

  it("counts a run that is due as running, not as planned in the past", async () => {
    vi.spyOn(controlPlane, "listLoops").mockResolvedValue({
      loops: [loopAt("due", -1_000), loopAt("later", 60_000)],
    });
    const result = render();

    await waitFor(() => expect(result.current.isAvailable).toBe(true));
    expect(result.current.loops.map((loop) => loop.running)).toEqual([
      true,
      false,
    ]);
  });

  it("is not available where another server answers with a web page", async () => {
    const listLoops = vi
      .spyOn(controlPlane, "listLoops")
      .mockResolvedValue({} as { loops: controlPlane.StandingLoop[] });
    const result = render();

    await waitFor(() => expect(listLoops).toHaveBeenCalled());
    expect(result.current.isAvailable).toBe(false);
    expect(result.current.loops).toEqual([]);
  });
});
