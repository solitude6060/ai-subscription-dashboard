import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { UsageLine } from "./usage-line";

const NOW_MS = Date.parse("2026-06-01T00:00:00.000Z");
const PERIOD_MS = 168_000_001;
const ELAPSED_MS = 67_200_000;

describe("UsageLine pace forecast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("shows a warning runs-out line when a progress line finishes before reset", () => {
    render(
      <UsageLine
        line={{
          type: "progress",
          label: "Session",
          used: 40,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: new Date(NOW_MS + (PERIOD_MS - ELAPSED_MS)).toISOString(),
          periodDurationMs: PERIOD_MS,
        }}
      />,
    );

    const pace = screen.getByText("Runs Out In 1d 4h · Before Reset");
    expect(pace).toHaveClass("usage-progress-pace");
    expect(pace).toHaveClass("warning");
    expect(screen.getByText("Resets in 1d 4h")).toBeInTheDocument();
  });

  test("shows no pace element when the progress line has no period length", () => {
    render(
      <UsageLine
        line={{
          type: "progress",
          label: "Session",
          used: 40,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: new Date(NOW_MS + 3_600_000).toISOString(),
        }}
      />,
    );

    expect(document.querySelector(".usage-progress-pace")).toBeNull();
    expect(screen.getByText("Resets in 1h 0m")).toBeInTheDocument();
  });

  test("passes the reading time through and keeps the reset label on the live clock", () => {
    const periodMs = 16_200_000;
    const elapsedMs = 8_100_000;
    const ageMs = 15 * 60_000;
    vi.setSystemTime(NOW_MS + ageMs);
    render(
      <UsageLine
        observedAt={new Date(NOW_MS).toISOString()}
        line={{
          type: "progress",
          label: "Session",
          used: 60,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: new Date(NOW_MS + (periodMs - elapsedMs)).toISOString(),
          periodDurationMs: periodMs,
        }}
      />,
    );

    const pace = screen.getByText("Runs Out In 1h 15m · Before Reset");
    expect(pace).toHaveClass("warning");
    expect(screen.getByText("Resets in 2h 0m")).toBeInTheDocument();
  });
});
