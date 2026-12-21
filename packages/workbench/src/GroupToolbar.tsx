import { Ellipsis, GapHorizontal, Lock, LockOpen, Rows2, X } from 'lucide-react';
import type { GroupNode } from './layout';
import { Button } from '@dela-agent/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@dela-agent/ui/dropdown-menu';

import { useWorkbenchLayout, useWorkbench } from './host';

export function GroupToolbar({ group }: { group: GroupNode }) {
  const { groupMenu } = useWorkbench();
  const splitGroup = useWorkbenchLayout((s) => s.splitGroup);
  const closeTabs = useWorkbenchLayout((s) => s.closeTabs);
  const toggleGroupLock = useWorkbenchLayout((s) => s.toggleGroupLock);
  const toggleLock = () => toggleGroupLock(group.id);
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {group.locked && (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="解锁标签组"
          title="标签组已锁定，点击解锁"
          onClick={toggleLock}
        >
          <Lock />
        </Button>
      )}
      {group.active && (
        <Button
          size="icon-xs"
          variant="ghost"
          className="hover:bg-hover-strong @max-[220px]:hidden"
          aria-label="向右分屏"
          title="向右分屏"
          onClick={() => splitGroup(group.id, 'vertical')}
        >
          <GapHorizontal />
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label="组操作" title="组操作">
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={!group.active}
            onSelect={() => splitGroup(group.id, 'horizontal')}
          >
            <Rows2 />
            向下分屏
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={toggleLock}>
            {group.locked ? <LockOpen /> : <Lock />}
            {group.locked ? '解锁标签组' : '锁定标签组'}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!group.active} onSelect={() => closeTabs(group.id, 'all')}>
            <X />
            关闭全部标签
          </DropdownMenuItem>
          {groupMenu?.(group)}{' '}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
