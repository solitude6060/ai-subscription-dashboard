import type { UsageRecord } from "../../../packages/core/src/types";
import { applySharedPool } from "../../../packages/providers/src/shared-pool";
import type { SqliteStorage } from "../../../packages/storage/src/index";

export async function sharedPoolRecords(
  storage: SqliteStorage,
  providerId: string,
  records: UsageRecord[],
): Promise<UsageRecord[]> {
  if (providerId.split(":")[0] !== "grok") return records;
  const enabledIds = new Set(
    (await storage.listProviderStatus())
      .filter((status) => status.enabled === true)
      .map((status) => status.providerId),
  );
  const cursorSnapshots = (await storage.listLatestUsageSnapshots()).filter(
    (row) => row.providerId.split(":")[0] === "cursor" && enabledIds.has(row.providerId),
  );
  return applySharedPool(providerId, records, cursorSnapshots);
}
