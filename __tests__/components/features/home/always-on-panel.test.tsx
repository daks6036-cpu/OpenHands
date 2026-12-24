import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { AlwaysOnPanel } from "#/components/features/home/always-on-panel";
import type { StandingLoop } from "#/utils/control-plane";

const LOOP: StandingLoop = {
  id: "loop-1",
  goal: "Keep the tests green",
  repo: null,
  branch: null,
  folder: null,
  intervalMinutes: 30,
  status: "active",
  running: true,
  runs: 4,
  lastRunAt: "2026-12-23T10:00:00.000Z",
  lastConversationId: "conversation-1",
  lastError: null,
  lastReport: null,
  nextRunAt: null,
  startedAt: "2026-12-23T08:00:00.000Z",
  workers: 1,
  preset: "all",
};

function renderPanel(loops: StandingLoop[]) {
  const onStop = vi.fn();
  const onStart = vi.fn();
  renderWithProviders(
    <AlwaysOnPanel
      loops={loops}
      stoppingId={null}
      onStop={onStop}
      onStart={onStart}
    />,
  );
  return { onStop, onStart };
}

describe("AlwaysOnPanel", () => {
  it("offers to start an agent when none is on", async () => {
    const { onStart } = renderPanel([]);
    await userEvent.click(screen.getByTestId("always-on-start"));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("shows what each agent does now, links to its last run and stops it", async () => {
    const { onStop } = renderPanel([
      LOOP,
      {
        ...LOOP,
        id: "loop-2",
        running: false,
        nextRunAt: new Date(Date.now() + 1_800_000).toISOString(),
        lastConversationId: null,
        lastError: "The model did not answer.",
      },
    ]);
    const [working, waiting] = screen.getAllByTestId("always-on-loop");

    expect(
      within(working).getByTestId("always-on-loop-status"),
    ).toHaveTextContent("HOME$ALWAYS_ON_WORKING");
    expect(within(working).getByTestId("always-on-open-run")).toHaveAttribute(
      "href",
      "/conversations/conversation-1",
    );
    expect(
      within(waiting).getByTestId("always-on-loop-status"),
    ).toHaveTextContent("HOME$ALWAYS_ON_NEXT_RUN");
    expect(waiting).toHaveTextContent("The model did not answer.");
    expect(within(waiting).queryByTestId("always-on-open-run")).toBeNull();

    await userEvent.click(within(waiting).getByTestId("always-on-stop"));
    expect(onStop).toHaveBeenCalledWith("loop-2");
  });
});
