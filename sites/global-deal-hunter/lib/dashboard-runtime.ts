import type { DashboardSnapshot, FeedScanSnapshot } from "./dashboard-snapshot-builder.ts";
import { buildFromSnapshot } from "./dashboard-snapshot-builder.ts";

export const DEFAULT_SNAPSHOT_SOURCE_URL =
  "https://raw.githubusercontent.com/free2way/discount/main/sites/global-deal-hunter/data/feed-scan.json";

export async function loadRemoteDashboard({
  fallback,
  sourceUrl = DEFAULT_SNAPSHOT_SOURCE_URL,
  fetchImpl = fetch,
}: {
  fallback: DashboardSnapshot;
  sourceUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<DashboardSnapshot> {
  try {
    const response = await fetchImpl(sourceUrl, {
      cache: "no-store",
      headers: { "cache-control": "no-cache" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`snapshot ${response.status}`);
    const snapshot = await response.json() as FeedScanSnapshot;
    const remoteTime = Date.parse(snapshot.generated_at);
    const bundledTime = Date.parse(fallback.latestScan.finished_at);
    if (!Number.isFinite(remoteTime) || remoteTime <= bundledTime) return fallback;
    return buildFromSnapshot(snapshot);
  } catch {
    return fallback;
  }
}
