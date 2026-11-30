import { describe, expect, test } from "bun:test";
import {
  clampUsageLimit,
  emptySessionMessage,
  formatDate,
  formatNumber,
  formatOptionalMoney,
  formatOptionalNumber,
  linesFromRaw,
  progressPaceLabel,
  progressResetLabel,
} from "./format";

const NOW = Date.parse("2026-10-10T08:00:00.000Z");

describe("progressResetLabel", () => {
  test("says the window starts on next use when an idle period has no reset time", () => {
    expect(
      progressResetLabel({
        used: 0,
        periodDurationMs: 18_000_000,
        nowMs: NOW,
      }),
    ).toBe("Window Starts On Next Use");
  });

  test("says a reset is due when the reset time is already past", () => {
    expect(
      progressResetLabel({
        used: 10,
        resetsAt: "2026-10-10T07:00:00.000Z",
        periodDurationMs: 18_000_000,
        nowMs: NOW,
      }),
    ).toBe("Reset Due · Refresh For New Value");
  });

  test("keeps a future reset countdown", () => {
    expect(
      progressResetLabel({
        used: 10,
        resetsAt: "2026-10-10T10:30:00.000Z",
        nowMs: NOW,
      }),
    ).toBe("Resets in 2h 30m");
  });

  test("does not invent a window message when usage has started without a reset time", () => {
    expect(
      progressResetLabel({
        used: 4,
        periodDurationMs: 18_000_000,
        nowMs: NOW,
      }),
    ).toBeNull();
  });

  test("does not invent a window message for idle usage without a period", () => {
    expect(progressResetLabel({ used: 0, nowMs: NOW })).toBeNull();
  });
});

describe("session record formatting", () => {
  test("returns Invalid Date for unparseable timestamps", () => {
    expect(formatDate("not-a-date")).toBe("Invalid Date");
  });

  test("renders unknown token counts and cost as a dash", () => {
    expect(formatOptionalNumber(undefined)).toBe("-");
    expect(formatOptionalNumber(null)).toBe("-");
    expect(formatOptionalNumber(0)).toBe(formatNumber(0));
    expect(formatOptionalMoney(undefined)).toBe("-");
    expect(formatOptionalMoney(null)).toBe("-");
    expect(formatOptionalMoney(0)).not.toBe("-");
  });

  test("clamps the record limit and defaults a blank value to 100", () => {
    expect(clampUsageLimit("")).toBe(100);
    expect(clampUsageLimit("   ")).toBe(100);
    expect(clampUsageLimit("0")).toBe(1);
    expect(clampUsageLimit("25")).toBe(25);
    expect(clampUsageLimit("5000")).toBe(1000);
    expect(clampUsageLimit("nope")).toBe(100);
  });

  test("uses a filter-specific empty message only when filters are active", () => {
    expect(emptySessionMessage(false)).toBe("No Usage Records Yet");
    expect(emptySessionMessage(true)).toBe("No Records Match These Filters");
  });
});

const PACE_NOW_MS = Date.parse("2026-06-01T00:00:00.000Z");

function paceWindow(input: { used: number; limit: number; periodMs: number; elapsedMs: number }) {
  return {
    used: input.used,
    limit: input.limit,
    periodDurationMs: input.periodMs,
    resetsAt: new Date(PACE_NOW_MS + (input.periodMs - input.elapsedMs)).toISOString(),
    nowMs: PACE_NOW_MS,
  };
}

describe("progressPaceLabel", () => {
  test("warns with a runs-out duration when usage finishes before the reset", () => {
    expect(progressPaceLabel(paceWindow({
      used: 40,
      limit: 100,
      periodMs: 168_000_001,
      elapsedMs: 67_200_000,
    }))).toEqual({
      text: "Runs Out In 1d 4h · Before Reset",
      tone: "warning",
    });
  });

  test("treats an exact 100% projection as on-track", () => {
    // Halfway through a five-hour window, with half the limit used.
    expect(progressPaceLabel(paceWindow({
      used: 50,
      limit: 100,
      periodMs: 18_000_000,
      elapsedMs: 9_000_000,
    }))).toEqual({
      text: "At This Pace: 100% Used At Reset",
      tone: "caution",
    });
  });

  test("marks an on-track projection in caution", () => {
    expect(progressPaceLabel(paceWindow({
      used: 46,
      limit: 100,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    }))).toEqual({
      text: "At This Pace: 92% Used At Reset",
      tone: "caution",
    });
  });

  test("marks an ahead projection as muted", () => {
    expect(progressPaceLabel(paceWindow({
      used: 205,
      limit: 1000,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    }))).toEqual({
      text: "At This Pace: 41% Used At Reset",
      tone: "muted",
    });
  });

  test("returns null when the reset time is missing or invalid", () => {
    const ready = paceWindow({ used: 40, limit: 100, periodMs: 10_000_000, elapsedMs: 5_000_000 });
    expect(progressPaceLabel({ ...ready, resetsAt: null })).toBeNull();
    expect(progressPaceLabel({ ...ready, resetsAt: undefined })).toBeNull();
    expect(progressPaceLabel({ ...ready, resetsAt: "" })).toBeNull();
    expect(progressPaceLabel({ ...ready, resetsAt: "   " })).toBeNull();
    expect(progressPaceLabel({ ...ready, resetsAt: "not-a-date" })).toBeNull();
  });

  test("returns null when the period length is missing or invalid", () => {
    const ready = paceWindow({ used: 40, limit: 100, periodMs: 10_000_000, elapsedMs: 5_000_000 });
    expect(progressPaceLabel({ ...ready, periodDurationMs: null })).toBeNull();
    expect(progressPaceLabel({ ...ready, periodDurationMs: undefined })).toBeNull();
    expect(progressPaceLabel({ ...ready, periodDurationMs: 0 })).toBeNull();
    expect(progressPaceLabel({ ...ready, periodDurationMs: -1 })).toBeNull();
    expect(progressPaceLabel({ ...ready, periodDurationMs: Number.NaN })).toBeNull();
  });

  test("returns null when nothing has been used", () => {
    expect(progressPaceLabel(paceWindow({
      used: 0,
      limit: 100,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    }))).toBeNull();
  });

  test("returns null when usage is already at the limit", () => {
    expect(progressPaceLabel(paceWindow({
      used: 100,
      limit: 100,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    }))).toBeNull();
    expect(progressPaceLabel(paceWindow({
      used: 120,
      limit: 100,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    }))).toBeNull();
  });

  test("returns null before 5% of the window has elapsed", () => {
    expect(progressPaceLabel(paceWindow({
      used: 10,
      limit: 100,
      periodMs: 100_000_000,
      elapsedMs: 4_999_999,
    }))).toBeNull();
  });

  test("shows a pace line once 5% of the window has elapsed", () => {
    expect(progressPaceLabel(paceWindow({
      used: 10,
      limit: 100,
      periodMs: 100_000_000,
      elapsedMs: 5_000_000,
    }))).toEqual({
      text: "Runs Out In 12h 30m · Before Reset",
      tone: "warning",
    });
  });

  test("returns null when the reset time has passed", () => {
    const period = paceWindow({ used: 40, limit: 100, periodMs: 10_000_000, elapsedMs: 5_000_000 });
    expect(progressPaceLabel({
      ...period,
      resetsAt: new Date(PACE_NOW_MS - 1_000).toISOString(),
    })).toBeNull();
    expect(progressPaceLabel({
      ...period,
      resetsAt: new Date(PACE_NOW_MS).toISOString(),
    })).toBeNull();
  });

  test("projects a dollar line with the same percent rules", () => {
    expect(progressPaceLabel(paceWindow({
      used: 30,
      limit: 50,
      periodMs: 259_200_000,
      elapsedMs: 129_600_000,
    }))).toEqual({
      text: "Runs Out In 1d 0h · Before Reset",
      tone: "warning",
    });
  });

  test("projects a count line with the same percent rules", () => {
    expect(progressPaceLabel(paceWindow({
      used: 120,
      limit: 500,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    }))).toEqual({
      text: "At This Pace: 48% Used At Reset",
      tone: "muted",
    });
  });

  test("treats 80% projected usage as ahead and just over 80% as on-track", () => {
    const window = { limit: 100, periodMs: 10_000_000, elapsedMs: 5_000_000 };
    expect(progressPaceLabel(paceWindow({ ...window, used: 40 }))).toEqual({
      text: "At This Pace: 80% Used At Reset",
      tone: "muted",
    });
    expect(progressPaceLabel(paceWindow({ ...window, used: 41 }))).toEqual({
      text: "At This Pace: 82% Used At Reset",
      tone: "caution",
    });
  });

  test("formats a runs-out duration in minutes", () => {
    expect(progressPaceLabel(paceWindow({
      used: 50,
      limit: 100,
      periodMs: 5_400_001,
      elapsedMs: 2_700_000,
    }))).toEqual({
      text: "Runs Out In 45m · Before Reset",
      tone: "warning",
    });
  });

  test("formats a runs-out duration in hours and under one minute", () => {
    expect(progressPaceLabel(paceWindow({
      used: 50,
      limit: 100,
      periodMs: 23_040_001,
      elapsedMs: 11_520_000,
    }))).toEqual({
      text: "Runs Out In 3h 12m · Before Reset",
      tone: "warning",
    });
    expect(progressPaceLabel(paceWindow({
      used: 99,
      limit: 100,
      periodMs: 3_000_001,
      elapsedMs: 2_970_000,
    }))).toEqual({
      text: "Runs Out In <1m · Before Reset",
      tone: "warning",
    });
  });

  test("keeps the reading's status and percent when the clock moves later", () => {
    const period = paceWindow({
      used: 46,
      limit: 100,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    });
    const observedAt = new Date(PACE_NOW_MS).toISOString();
    const atReading = {
      text: "At This Pace: 92% Used At Reset",
      tone: "caution" as const,
    };
    expect(progressPaceLabel({ ...period, observedAt })).toEqual(atReading);
    // One million ms later the live clock would project 77% and fade to grey.
    expect(progressPaceLabel({
      ...period,
      observedAt,
      nowMs: PACE_NOW_MS + 1_000_000,
    })).toEqual(atReading);
  });

  test("shrinks the run-out countdown by the age of the reading", () => {
    const observedAt = new Date(PACE_NOW_MS).toISOString();
    const period = {
      used: 60,
      limit: 100,
      periodDurationMs: 16_200_000,
      resetsAt: new Date(PACE_NOW_MS + 8_100_000).toISOString(),
      observedAt,
    };
    expect(progressPaceLabel({ ...period, nowMs: PACE_NOW_MS })).toEqual({
      text: "Runs Out In 1h 30m · Before Reset",
      tone: "warning",
    });
    expect(progressPaceLabel({ ...period, nowMs: PACE_NOW_MS + 15 * 60_000 })).toEqual({
      text: "Runs Out In 1h 15m · Before Reset",
      tone: "warning",
    });
  });

  test("says the limit is already reached when the reading's run-out time has passed", () => {
    const period = {
      used: 60,
      limit: 100,
      periodDurationMs: 16_200_000,
      resetsAt: new Date(PACE_NOW_MS + 8_100_000).toISOString(),
      observedAt: new Date(PACE_NOW_MS).toISOString(),
    };
    expect(progressPaceLabel({ ...period, nowMs: PACE_NOW_MS + 90 * 60_000 })).toEqual({
      text: "At This Pace: Limit Reached By Now · Refresh For New Value",
      tone: "warning",
    });
  });

  test("uses the live clock when the observation time is missing, invalid, or later than now", () => {
    const period = paceWindow({
      used: 46,
      limit: 100,
      periodMs: 10_000_000,
      elapsedMs: 5_000_000,
    });
    const live = {
      text: "At This Pace: 92% Used At Reset",
      tone: "caution" as const,
    };
    expect(progressPaceLabel(period)).toEqual(live);
    expect(progressPaceLabel({ ...period, observedAt: undefined })).toEqual(live);
    expect(progressPaceLabel({ ...period, observedAt: "" })).toEqual(live);
    expect(progressPaceLabel({ ...period, observedAt: "not-a-date" })).toEqual(live);
    expect(progressPaceLabel({
      ...period,
      observedAt: new Date(PACE_NOW_MS + 60_000).toISOString(),
    })).toEqual(live);
  });

  test("hides the pace line when the reset is due at the live clock", () => {
    const period = {
      used: 60,
      limit: 100,
      periodDurationMs: 16_200_000,
      resetsAt: new Date(PACE_NOW_MS + 8_100_000).toISOString(),
      observedAt: new Date(PACE_NOW_MS).toISOString(),
    };
    expect(progressPaceLabel({ ...period, nowMs: PACE_NOW_MS + 8_100_000 })).toBeNull();
  });
});

describe("linesFromRaw quota records", () => {
  test("keeps the window length so a MiniMax quota line can show a pace", () => {
    const lines = linesFromRaw({
      planName: "Plus",
      quota: { format: "count", used: 30, limit: 100, suffix: "prompts", resetsAt: "2026-06-01T05:00:00.000Z", periodDurationMs: 5 * 3_600_000 },
    });
    expect(lines[0]).toMatchObject({ type: "progress", resetsAt: "2026-06-01T05:00:00.000Z", periodDurationMs: 18_000_000 });
  });
});
