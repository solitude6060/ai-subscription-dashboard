import { describe, expect, test } from "bun:test";
import type { UsageRecord } from "../../core/src/types";
import { applySharedPool } from "../src/shared-pool";

const RESET = "2026-12-15T00:00:00.000Z";
const PERIOD = 7 * 24 * 60 * 60 * 1000;
const SHARED = {
  type: "text",
  label: "Weekly",
  value: "Shared pool, shown on Grok Build (Cursor account)",
};

function snapshot(providerId: string, lines: unknown[]): UsageRecord {
  return {
    id: providerId + "-snap",
    providerId,
    tool: "OpenUsage Plugin Snapshot",
    source: "api",
    startedAt: "2026-12-01T00:00:00.000Z",
    raw: { lines },
  };
}

function weekly(periodDurationMs = PERIOD, resetsAt = RESET) {
  return {
    type: "progress",
    label: "Weekly",
    used: 12,
    limit: 100,
    format: { kind: "percent" },
    resetsAt,
    periodDurationMs,
  };
}

function pool(periodDurationMs = PERIOD, resetsAt = RESET) {
  return {
    type: "progress",
    label: "Weekly Pool",
    used: 12,
    limit: 100,
    format: { kind: "percent" },
    resetsAt,
    periodDurationMs,
  };
}

const badge = { type: "badge", label: "Billing", text: "Unified Plan" };

describe("shared pool", () => {
  test("replaces the grok weekly line when the windows match to the millisecond", () => {
    const spend: UsageRecord = {
      id: "spend",
      providerId: "grok",
      tool: "Grok Session",
      source: "local-log",
      startedAt: "2026-12-01T00:00:00.000Z",
    };
    const records = [snapshot("grok", [weekly(), badge]), spend];
    const next = applySharedPool("grok", records, [snapshot("cursor", [pool()])]);
    const lines = (next[0]?.raw as { lines: unknown[] }).lines;

    expect(next).not.toBe(records);
    expect(lines[0]).toEqual(SHARED);
    expect(lines[1]).toBe(badge);
    expect(next[1]).toBe(spend);
  });

  test("leaves the same records when the windows differ by 1 ms", () => {
    const records = [snapshot("grok", [weekly(), badge])];
    expect(applySharedPool("grok", records, [snapshot("cursor", [pool(PERIOD + 1)])])).toBe(records);
  });

  test("leaves the same records when the unified badge is absent", () => {
    const records = [snapshot("grok", [weekly()])];
    expect(applySharedPool("grok", records, [snapshot("cursor", [pool()])])).toBe(records);
  });

  test("leaves the same records when cursor only has Total usage", () => {
    const records = [snapshot("grok", [weekly(), badge])];
    const cursor = [snapshot("cursor", [{
      type: "progress",
      label: "Total usage",
      used: 12,
      limit: 100,
      format: { kind: "percent" },
      resetsAt: RESET,
      periodDurationMs: PERIOD,
    }])];
    expect(applySharedPool("grok", records, cursor)).toBe(records);
  });

  test("matches a cursor account id", () => {
    const records = [snapshot("grok", [weekly(), badge])];
    const next = applySharedPool("grok", records, [snapshot("cursor:acct", [pool()])]);
    expect((next[0]?.raw as { lines: Array<{ type: string }> }).lines[0]?.type).toBe("text");
  });
});
