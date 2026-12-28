import {
  Ellipsis,
  GapHorizontal,
  Globe,
  Lock,
  LockOpen,
  MessageSquareDot,
  Rows2,
  SquarePen,
  SquareTerminal,
  X,
} from 'lucide-react';
import { browserTabId } from '../../../modules/browser/contract';
import { parseChatTabId } from '../../../core/protocol/workbench';
import { openSidechat, useSessions } from '../../../modules/chat/view';
import type { GroupNode } from '../../../modules/workspace/contract';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useAfterMenuClose,
} from '../../../ui/dropdown-menu';
import { useNavigationStore } from '../navigation/view';
import { useWorkbenchLayout } from './layout-store';

export function GroupToolbar({ group }: { group: GroupNode }) {
  const projectId = useWorkbenchLayout((s) => s.projectId);
  const splitGroup = useWorkbenchLayout((s) => s.splitGroup);
  const closeTabs = useWorkbenchLayout((s) => s.closeTabs);
  const toggleGroupLock = useWorkbenchLayout((s) => s.toggleGroupLock);
  const openTab = useWorkbenchLayout((s) => s.openTab);
  const afterMenuClose = useAfterMenuClose();
  const chat = parseChatTabId(group.active);
  const subagent = useSessions((state) => chat && state.chats[chat.sessionId]?.subagent);
  const parentId = !subagent && chat ? (chat.parentId ?? chat.sessionId) : null;
  const toggleLock = () => toggleGroupLock(group.id);
  const newSession = () => {
    void useNavigationStore.getState().newChat(projectId, { groupId: group.id });
  };
  const newTerminal = () => {
    if (projectId) useNavigationStore.getState().newTerminal(projectId, group.id);
  };
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {group.locked && (
        <Tooltip content="标签组已锁定，点击解锁">
          <Button size="icon-xs" variant="ghost" aria-label="解锁标签组" onClick={toggleLock}>
            <Lock />
          </Button>
        </Tooltip>
      )}
      {group.active && (
        <Tooltip content="向右分屏">
          <Button
            size="icon-xs"
            variant="ghost"
            className="hover:bg-hover-strong @max-[220px]:hidden"
            aria-label="向右分屏"
            onClick={() => splitGroup(group.id, 'vertical')}
          >
            <GapHorizontal />
          </Button>
        </Tooltip>
      )}
      <DropdownMenu>
        <Tooltip content="组操作">
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label="组操作">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="end" onCloseAutoFocus={afterMenuClose.onCloseAutoFocus}>
          <DropdownMenuItem
            disabled={!group.active}
            onSelect={() => splitGroup(group.id, 'vertical')}
          >
            <GapHorizontal />
            向右分屏
          </DropdownMenuItem>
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
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={newSession}>
            <SquarePen />
            新增会话
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!parentId}
            title={parentId ? undefined : '请先选中主会话'}
            onSelect={() => {
              if (parentId)
                afterMenuClose.defer(
                  () => void openSidechat(useNavigationStore.getState().navigate, parentId),
                );
            }}
          >
            <MessageSquareDot />
            新增旁问对话
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!projectId}
            onSelect={newTerminal}
            title={projectId ? undefined : '通用工作台没有关联项目，无法打开终端'}
          >
            <SquareTerminal />
            新增终端
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              afterMenuClose.defer(() =>
                openTab(browserTabId(projectId, crypto.randomUUID()), group.id),
              )
            }
          >
            <Globe />
            新建浏览器标签
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
