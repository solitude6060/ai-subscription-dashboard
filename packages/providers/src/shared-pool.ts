import type { UsageRecord } from "../../core/src/types";

const SHARED_WEEKLY_VALUE = "Shared pool, shown on Grok Build (Cursor account)";

interface PoolWindow {
  resetsAtMs: number;
  periodDurationMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function linesOf(record: UsageRecord): unknown[] | null {
  if (!isRecord(record.raw) || !Array.isArray(record.raw.lines)) return null;
  return record.raw.lines;
}

function poolWindows(snapshots: UsageRecord[]): PoolWindow[] {
  const windows: PoolWindow[] = [];
  for (const snapshot of snapshots) {
    const lines = linesOf(snapshot);
    if (!lines) continue;
    for (const line of lines) {
      if (!isRecord(line) || line.type !== "progress" || line.label !== "Weekly Pool") continue;
      const resetsAtMs = typeof line.resetsAt === "string" ? Date.parse(line.resetsAt) : Number.NaN;
      const periodDurationMs = line.periodDurationMs;
      if (!Number.isFinite(resetsAtMs) || typeof periodDurationMs !== "number" || !Number.isFinite(periodDurationMs)) {
        continue;
      }
      windows.push({ resetsAtMs, periodDurationMs });
    }
  }
  return windows;
}

function hasUnifiedBadge(lines: unknown[]): boolean {
  return lines.some((line) =>
    isRecord(line) && line.type === "badge" && line.label === "Billing" && line.text === "Unified Plan",
  );
}

function weeklyMatches(line: unknown, windows: PoolWindow[]): boolean {
  if (!isRecord(line) || line.type !== "progress" || line.label !== "Weekly") return false;
  const resetsAtMs = typeof line.resetsAt === "string" ? Date.parse(line.resetsAt) : Number.NaN;
  const periodDurationMs = line.periodDurationMs;
  if (!Number.isFinite(resetsAtMs) || typeof periodDurationMs !== "number" || !Number.isFinite(periodDurationMs)) {
    return false;
  }
  return windows.some((window) => window.resetsAtMs === resetsAtMs && window.periodDurationMs === periodDurationMs);
}

export function applySharedPool(
  providerId: string,
  records: UsageRecord[],
  cursorSnapshots: UsageRecord[],
): UsageRecord[] {
  if (providerId.split(":")[0] !== "grok") return records;
  const windows = poolWindows(cursorSnapshots);
  if (windows.length === 0) return records;

  let changed = false;
  const next = records.map((record) => {
    if (record.tool !== "OpenUsage Plugin Snapshot") return record;
    const lines = linesOf(record);
    if (!lines || !hasUnifiedBadge(lines) || !lines.some((line) => weeklyMatches(line, windows))) return record;
    changed = true;
    return {
      ...record,
      raw: {
        ...(record.raw as Record<string, unknown>),
        lines: lines.map((line) => weeklyMatches(line, windows)
          ? { type: "text", label: "Weekly", value: SHARED_WEEKLY_VALUE }
          : line),
      },
    };
  });
  return changed ? next : records;
}
