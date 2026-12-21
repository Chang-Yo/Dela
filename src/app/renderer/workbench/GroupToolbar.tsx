import { SquarePen, SquareTerminal } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@dela-agent/ui/dropdown-menu';
import { useNavigationStore } from '../navigation/view';
import { useWorkbenchLayout } from './layout-store';
import type { GroupNode } from '@dela-agent/workbench/layout';

export function DesktopGroupMenu({ group }: { group: GroupNode }) {
  const projectId = useWorkbenchLayout((s) => s.projectId);
  const newSession = () => {
    void useNavigationStore.getState().newChat(projectId, group.id);
  };
  const newTerminal = () => {
    if (projectId) useNavigationStore.getState().newTerminal(projectId, group.id);
  };
  return (
    <>
      {' '}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={newSession}>
        <SquarePen />
        新增会话
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!projectId}
        onSelect={newTerminal}
        title={projectId ? undefined : '通用工作台没有关联项目，无法打开终端'}
      >
        <SquareTerminal />
        新增终端
      </DropdownMenuItem>
    </>
  );
}
