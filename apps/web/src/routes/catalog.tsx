import { createFileRoute } from '@tanstack/react-router';
import { CatalogIndexView } from '@/components/report-view.tsx';
import { loadCatalogEntries } from '@/server/web-loaders.ts';

function CatalogPage() {
  const entries = Route.useLoaderData();
  return <CatalogIndexView entries={entries} />;
}

export const Route = createFileRoute('/catalog')({
  loader: () => loadCatalogEntries(),
  component: CatalogPage,
});
