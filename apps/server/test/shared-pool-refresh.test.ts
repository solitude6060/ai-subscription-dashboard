import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageRecord } from "../../../packages/core/src/types";
import type { UsageProvider } from "../../../packages/providers/src/index";
import { SqliteStorage } from "../../../packages/storage/src/index";
import { createRequestHandler } from "../src/index";
import { sharedPoolRecords } from "../src/shared-pool-refresh";

let dataDir: string;
let previousDataDir: string | undefined;
let storage: SqliteStorage;

const RESET = "2026-12-15T00:00:00.000Z";
const PERIOD = 7 * 24 * 60 * 60 * 1000;

beforeEach(async () => {
  previousDataDir = process.env.OPENUSAGE_WEBUI_DIR;
  dataDir = mkdtempSync(join(tmpdir(), "openusage-shared-pool-"));
  process.env.OPENUSAGE_WEBUI_DIR = dataDir;
  storage = new SqliteStorage();
  await storage.init();
});

afterEach(() => {
  storage.close();
  if (previousDataDir === undefined) delete process.env.OPENUSAGE_WEBUI_DIR;
  else process.env.OPENUSAGE_WEBUI_DIR = previousDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("shared pool refresh", () => {
  test("stores the grok weekly line as text after a matching cursor weekly pool", async () => {
    const cursorSnapshot: UsageRecord = {
      id: "cursor-snap",
      providerId: "cursor:acct",
      tool: "OpenUsage Plugin Snapshot",
      source: "api",
      startedAt: "2026-12-01T00:00:00.000Z",
      raw: {
        lines: [{
          type: "progress",
          label: "Weekly Pool",
          used: 40,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: RESET,
          periodDurationMs: PERIOD,
        }],
      },
    };
    await storage.upsertUsageRecords([cursorSnapshot]);
    await storage.upsertProviderStatus({
      providerId: "cursor:acct",
      name: "Grok Build (Cursor account)",
      enabled: true,
      detected: true,
    });

    const provider: UsageProvider = {
      id: "grok",
      name: "Grok (xAI account)",
      detect: async () => true,
      refresh: async () => [{
        id: "grok-snap",
        providerId: "grok",
        tool: "OpenUsage Plugin Snapshot",
        source: "api",
        startedAt: "2026-12-02T00:00:00.000Z",
        raw: {
          lines: [
            {
              type: "progress",
              label: "Weekly",
              used: 40,
              limit: 100,
              format: { kind: "percent" },
              resetsAt: RESET,
              periodDurationMs: PERIOD,
            },
            { type: "badge", label: "Billing", text: "Unified Plan" },
          ],
        },
      }],
    };
    const handle = createRequestHandler(storage, { host: "127.0.0.1", port: 6736 }, undefined, [provider]);
    const response = await handle(new Request("http://127.0.0.1:6736/api/providers/grok/refresh", { method: "POST" }));

    expect(response.status).toBe(200);
    const stored = (await storage.listLatestUsageSnapshots()).find((row) => row.providerId === "grok");
    const lines = (stored?.raw as { lines: Array<Record<string, unknown>> }).lines;
    expect(lines.find((line) => line.label === "Weekly")).toEqual({
      type: "text",
      label: "Weekly",
      value: "Shared pool, shown on Grok Build (Cursor account)",
    });
    expect(lines.some((line) => line.type === "progress" && line.label === "Weekly")).toBe(false);
  });

  test("leaves the grok weekly line in place for a disabled cursor snapshot and replaces it for an enabled one", async () => {
    const cursorSnapshot: UsageRecord = {
      id: "cursor-snap",
      providerId: "cursor:acct",
      tool: "OpenUsage Plugin Snapshot",
      source: "api",
      startedAt: "2026-12-01T00:00:00.000Z",
      raw: {
        lines: [{
          type: "progress",
          label: "Weekly Pool",
          used: 40,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: RESET,
          periodDurationMs: PERIOD,
        }],
      },
    };
    await storage.upsertUsageRecords([cursorSnapshot]);
    const provider: UsageProvider = {
      id: "grok",
      name: "Grok (xAI account)",
      detect: async () => true,
      refresh: async () => [{
        id: "grok-snap",
        providerId: "grok",
        tool: "OpenUsage Plugin Snapshot",
        source: "api",
        startedAt: "2026-12-02T00:00:00.000Z",
        raw: {
          lines: [
            {
              type: "progress",
              label: "Weekly",
              used: 40,
              limit: 100,
              format: { kind: "percent" },
              resetsAt: RESET,
              periodDurationMs: PERIOD,
            },
            { type: "badge", label: "Billing", text: "Unified Plan" },
          ],
        },
      }],
    };
    const handle = createRequestHandler(storage, { host: "127.0.0.1", port: 6736 }, undefined, [provider]);

    await storage.upsertProviderStatus({
      providerId: "cursor:acct",
      name: "Grok Build (Cursor account)",
      enabled: false,
      detected: true,
    });
    const disabled = await handle(new Request("http://127.0.0.1:6736/api/providers/grok/refresh", { method: "POST" }));
    expect(disabled.status).toBe(200);
    const disabledStored = (await storage.listLatestUsageSnapshots()).find((row) => row.providerId === "grok");
    const disabledLines = (disabledStored?.raw as { lines: Array<Record<string, unknown>> }).lines;
    expect(disabledLines.find((line) => line.label === "Weekly")).toMatchObject({
      type: "progress",
      label: "Weekly",
      used: 40,
      limit: 100,
    });

    await storage.upsertProviderStatus({
      providerId: "cursor:acct",
      name: "Grok Build (Cursor account)",
      enabled: true,
      detected: true,
    });
    const enabled = await handle(new Request("http://127.0.0.1:6736/api/providers/grok/refresh", { method: "POST" }));
    expect(enabled.status).toBe(200);
    const enabledStored = (await storage.listLatestUsageSnapshots()).find((row) => row.providerId === "grok");
    const enabledLines = (enabledStored?.raw as { lines: Array<Record<string, unknown>> }).lines;
    expect(enabledLines.find((line) => line.label === "Weekly")).toEqual({
      type: "text",
      label: "Weekly",
      value: "Shared pool, shown on Grok Build (Cursor account)",
    });
  });

  test("sharedPoolRecords ignores a disabled cursor snapshot and applies an enabled one", async () => {
    const cursorSnapshot: UsageRecord = {
      id: "cursor-snap",
      providerId: "cursor:acct",
      tool: "OpenUsage Plugin Snapshot",
      source: "api",
      startedAt: "2026-12-01T00:00:00.000Z",
      raw: {
        lines: [{
          type: "progress",
          label: "Weekly Pool",
          used: 40,
          limit: 100,
          format: { kind: "percent" },
          resetsAt: RESET,
          periodDurationMs: PERIOD,
        }],
      },
    };
    const grokRecord: UsageRecord = {
      id: "grok-snap",
      providerId: "grok",
      tool: "OpenUsage Plugin Snapshot",
      source: "api",
      startedAt: "2026-12-02T00:00:00.000Z",
      raw: {
        lines: [
          {
            type: "progress",
            label: "Weekly",
            used: 40,
            limit: 100,
            format: { kind: "percent" },
            resetsAt: RESET,
            periodDurationMs: PERIOD,
          },
          { type: "badge", label: "Billing", text: "Unified Plan" },
        ],
      },
    };
    await storage.upsertUsageRecords([cursorSnapshot]);
    const input = [grokRecord];

    expect(await sharedPoolRecords(storage, "grok", input)).toBe(input);
    expect(await sharedPoolRecords(storage, "cursor", input)).toBe(input);

    await storage.upsertProviderStatus({
      providerId: "cursor:acct",
      name: "Grok Build (Cursor account)",
      enabled: false,
      detected: true,
    });
    expect(await sharedPoolRecords(storage, "grok", input)).toBe(input);

    await storage.upsertProviderStatus({
      providerId: "cursor:acct",
      name: "Grok Build (Cursor account)",
      enabled: true,
      detected: true,
    });
    const applied = await sharedPoolRecords(storage, "grok", input);
    const lines = (applied[0]?.raw as { lines: Array<Record<string, unknown>> }).lines;
    expect(lines.find((line) => line.label === "Weekly")).toEqual({
      type: "text",
      label: "Weekly",
      value: "Shared pool, shown on Grok Build (Cursor account)",
    });
  });
});
