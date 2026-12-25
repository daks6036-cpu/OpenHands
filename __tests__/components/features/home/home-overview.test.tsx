import { screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import {
  greetingKey,
  HomeOverview,
  nextRunOf,
} from "#/components/features/home/home-overview";
import { I18nKey } from "#/i18n/declaration";
import type { StandingLoop } from "#/utils/control-plane";

const NOW = new Date("2026-12-25T10:00:00");

function loop(patch: Partial<StandingLoop>): StandingLoop {
  return {
    id: "loop",
    goal: "Keep the tests green",
    repo: null,
    branch: null,
    folder: null,
    intervalMinutes: 30,
    status: "active",
    running: false,
    runs: 0,
    lastRunAt: null,
    lastConversationId: null,
    lastError: null,
    lastReport: null,
    nextRunAt: null,
    startedAt: "2026-12-25T08:00:00.000Z",
    workers: 1,
    preset: "all",
    ...patch,
  } as StandingLoop;
}

describe("greetingKey", () => {
  it.each([
    [0, I18nKey.HOME$OVERVIEW_GREETING_MORNING],
    [11, I18nKey.HOME$OVERVIEW_GREETING_MORNING],
    [12, I18nKey.HOME$OVERVIEW_GREETING_AFTERNOON],
    [17, I18nKey.HOME$OVERVIEW_GREETING_AFTERNOON],
    [18, I18nKey.HOME$OVERVIEW_GREETING_EVENING],
    [23, I18nKey.HOME$OVERVIEW_GREETING_EVENING],
  ])("hour %i uses the right greeting", (hour, key) => {
    expect(greetingKey(hour)).toBe(key);
  });
});

describe("nextRunOf", () => {
  it("returns the earliest future run of an active agent", () => {
    const soon = loop({ id: "a", nextRunAt: "2026-12-25T10:30:00" });
    const later = loop({ id: "b", nextRunAt: "2026-12-25T12:00:00" });
    const paused = loop({
      id: "c",
      status: "stopped",
      nextRunAt: "2026-12-25T10:05:00",
    });
    const past = loop({ id: "d", nextRunAt: "2026-12-25T09:00:00" });
    expect(nextRunOf([later, paused, past, soon], NOW)?.getTime()).toBe(
      new Date("2026-12-25T10:30:00").getTime(),
    );
  });

  it("returns null when nothing is scheduled", () => {
    expect(nextRunOf([loop({})], NOW)).toBeNull();
    expect(nextRunOf([], NOW)).toBeNull();
  });
});

describe("HomeOverview", () => {
  it("counts active agents and total runs", () => {
    renderWithProviders(
      <HomeOverview
        now={NOW}
        onStartTask={vi.fn()}
        loops={[
          loop({ id: "1", runs: 3 }),
          loop({ id: "2", runs: 5 }),
          loop({ id: "3", status: "stopped", runs: 10 }),
        ]}
      />,
    );
    expect(screen.getByTestId("home-stat-agents")).toHaveTextContent("2");
    expect(screen.getByTestId("home-stat-runs")).toHaveTextContent("18");
  });

  it("shows a greeting for the given time", () => {
    renderWithProviders(
      <HomeOverview now={NOW} onStartTask={vi.fn()} loops={[]} />,
    );
    expect(screen.getByTestId("home-overview-greeting")).toHaveTextContent(
      I18nKey.HOME$OVERVIEW_GREETING_MORNING,
    );
    expect(screen.getByTestId("home-stat-next")).toHaveTextContent(
      I18nKey.HOME$OVERVIEW_NONE,
    );
  });

  it("scrolls to the composer through the task action", () => {
    const onStartTask = vi.fn();
    renderWithProviders(
      <HomeOverview now={NOW} onStartTask={onStartTask} loops={[]} />,
    );
    fireEvent.click(screen.getByTestId("home-action-task"));
    expect(onStartTask).toHaveBeenCalledTimes(1);
  });
});
