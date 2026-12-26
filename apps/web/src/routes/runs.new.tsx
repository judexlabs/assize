import { createFileRoute } from '@tanstack/react-router';
import { RunLauncherView } from '@/components/report-view.tsx';

function NewRunPage() {
  return <RunLauncherView />;
}

export const Route = createFileRoute('/runs/new')({
  component: NewRunPage,
});
