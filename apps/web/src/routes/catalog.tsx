import { createFileRoute } from '@tanstack/react-router';
import { CatalogIndexView } from '@/components/report-view.tsx';

function CatalogPage() {
  return <CatalogIndexView entries={[]} />;
}

export const Route = createFileRoute('/catalog')({
  component: CatalogPage,
});
