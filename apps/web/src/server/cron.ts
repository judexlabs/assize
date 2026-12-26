export const DEV_RETENTION_DAYS = 30;
export const VERIFIED_RETENTION_DAYS = 365;

export interface RetentionBundleRecord {
  bundleId: string;
  mode: 'dev' | 'verified';
  indexed: boolean;
  createdAt: string;
}

export interface MaintenanceStore {
  listBundles: () => Promise<RetentionBundleRecord[]>;
  deleteBundle: (bundleId: string) => Promise<void>;
  pruneStaleState: (cutoffIso: string) => Promise<number>;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export async function runDailyMaintenance(
  store: MaintenanceStore,
  nowIso: string = new Date().toISOString(),
): Promise<{ deletedBundles: string[]; prunedStateRows: number }> {
  const nowMs = Date.parse(nowIso);
  const bundles = await store.listBundles();
  const deletedBundles: string[] = [];

  for (const bundle of bundles) {
    if (bundle.indexed) {
      continue;
    }
    const ageDays = (nowMs - Date.parse(bundle.createdAt)) / MS_PER_DAY;
    const ttlDays = bundle.mode === 'dev' ? DEV_RETENTION_DAYS : VERIFIED_RETENTION_DAYS;
    if (ageDays > ttlDays) {
      await store.deleteBundle(bundle.bundleId);
      deletedBundles.push(bundle.bundleId);
    }
  }

  const prunedStateRows = await store.pruneStaleState(
    new Date(nowMs - 7 * MS_PER_DAY).toISOString(),
  );
  return { deletedBundles, prunedStateRows };
}
