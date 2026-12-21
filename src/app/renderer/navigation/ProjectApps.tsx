import { Blocks } from 'lucide-react';
import { DropdownMenuItem } from '@dela-agent/ui/dropdown-menu';
import { useApps } from '../../../modules/apps/view';
import { useNavigationStore } from './view';

export function useProjectApps() {
  const { data } = useApps();
  return (data ?? []).flatMap((app) =>
    app.enabled && app.projectMenu ? [{ id: app.id, ...app.projectMenu }] : [],
  );
}
export function ProjectAppItem({
  app,
  projectId,
}: {
  app: ReturnType<typeof useProjectApps>[number];
  projectId: string;
}) {
  return (
    <DropdownMenuItem
      onSelect={() =>
        useNavigationStore
          .getState()
          .navigate({ page: 'application', id: app.id, view: app.view, params: { projectId } })
      }
    >
      <Blocks />
      {app.label}
    </DropdownMenuItem>
  );
}
