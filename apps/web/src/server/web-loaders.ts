import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import type { AssizeEnv } from './env.ts';
import type { CatalogReportItem, ReportLookupResult } from './run-store.ts';
import type { WebSessionUser } from './web-auth.ts';

const ReportIdSchema = z.object({
  reportId: z.string().min(1).max(128),
});

async function loadRuntimeContext() {
  const [{ env }, { getRequest }, dbMod, authMod] = await Promise.all([
    import('cloudflare:workers'),
    import('@tanstack/react-start/server'),
    import('../db/index.ts'),
    import('./web-auth.ts'),
  ]);
  const typedEnv = env as AssizeEnv;
  const request = getRequest();
  const db = dbMod.createDb(typedEnv.DB);
  const user: WebSessionUser | null = request
    ? await authMod.readWebSession(request, typedEnv)
    : null;
  return { typedEnv, db, user };
}

export const loadViewerSession = createServerFn({ method: 'GET' }).handler(async () => {
  const { typedEnv, user } = await loadRuntimeContext();
  const oidcEnabled = Boolean(
    typedEnv.OIDC_ISSUER_URL && typedEnv.OIDC_CLIENT_ID && typedEnv.OIDC_CLIENT_SECRET,
  );
  return {
    authenticated: user !== null,
    user,
    oidcEnabled,
  };
});

export const loadCatalogEntries = createServerFn({ method: 'GET' }).handler(
  async (): Promise<CatalogReportItem[]> => {
    const [{ db }, storeMod] = await Promise.all([loadRuntimeContext(), import('./run-store.ts')]);
    return storeMod.listCatalogReports(db);
  },
);

export const loadReportById = createServerFn({ method: 'GET' })
  .validator(ReportIdSchema)
  .handler(async ({ data }): Promise<ReportLookupResult> => {
    const [{ db, user }, storeMod] = await Promise.all([
      loadRuntimeContext(),
      import('./run-store.ts'),
    ]);
    return storeMod.loadReportDetail(db, data.reportId, user?.userId ?? null);
  });
