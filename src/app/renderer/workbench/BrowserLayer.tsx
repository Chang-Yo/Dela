// 网页标签的外壳接线：常驻层放在各视图之外，离开工作台再回来时网页保持原样。
import { useEffect, useState } from 'react';
import { MessageSquare, SquarePen } from 'lucide-react';
import {
  BrowserPages,
  onBrowserEvent,
  useBrowserStore,
  type CommentTargetsProps,
} from '../../../modules/browser/view';
import { addDraftComment, useSessionTabs } from '../../../modules/chat/view';
import { Button } from '../../../ui/button';
import { useNavigationStore } from '../navigation/view';
import { walkGroups } from './layout-schema';
import { useWorkbenchLayout } from './layout-store';
import { openBrowserTab } from './open-target';

export function BrowserCommentTargets({ comment, onDone }: CommentTargetsProps) {
  const root = useWorkbenchLayout((state) => state.root);
  const [adding, setAdding] = useState(false);
  const workbench = walkGroups(root);
  const addNew = async () => {
    setAdding(true);
    const id = await useNavigationStore
      .getState()
      .newChat(useWorkbenchLayout.getState().projectId, { fresh: true });
    if (!id) {
      setAdding(false);
      return;
    }
    addDraftComment(id, comment);
    onDone();
  };
  return (
    <>
      {workbench.map((group, index) => (
        <ChatTargets
          key={group.id}
          index={index}
          tabs={group.tabs.filter(
            (tab) =>
              tab.startsWith('chat:') && workbench.find((g) => g.tabs.includes(tab)) === group,
          )}
          disabled={adding}
          onSelect={(id) => {
            addDraftComment(id, comment);
            onDone();
            useWorkbenchLayout.getState().openTab(`chat:${id}`, group.id);
          }}
        />
      ))}
      <Button
        className="w-full justify-start text-ink"
        variant="ghost"
        disabled={adding}
        onClick={addNew}
      >
        <SquarePen /> 新建对话
      </Button>
    </>
  );
}

// 会话标题按标签组查询，与工作台恢复布局时的查询上限一致。
function ChatTargets({
  tabs,
  index,
  disabled,
  onSelect,
}: {
  tabs: string[];
  index: number;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const ids = tabs.map((tab) => tab.slice('chat:'.length));
  const info = useSessionTabs(ids);
  return ids.map((id, i) => {
    const chat = info[id];
    if (!chat || chat.subagent) return null;
    return (
      <Button
        key={id}
        className="w-full justify-start"
        variant="ghost"
        disabled={disabled}
        onClick={() => onSelect(id)}
      >
        <MessageSquare />
        <span className="truncate">{chat.title || '新对话'}</span>
        <span className="ml-auto shrink-0 text-xs text-ink-3">
          第 {index + 1} 栏 · 对话 {i + 1}
        </span>
      </Button>
    );
  });
}

export function BrowserLayer() {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const start = () => setDragging(true);
    const finish = () => setDragging(false);
    window.addEventListener('dragstart', start, true);
    window.addEventListener('dragend', finish, true);
    window.addEventListener('drop', finish, true);
    return () => {
      window.removeEventListener('dragstart', start, true);
      window.removeEventListener('dragend', finish, true);
      window.removeEventListener('drop', finish, true);
    };
  }, []);

  useEffect(() => onBrowserEvent('openPage', openBrowserTab), []);

  // 网页焦点事件可能晚于按键，用实际发出按键的页面定位分栏。
  useEffect(
    () =>
      onBrowserEvent('shortcut', ({ contentsId, key }) => {
        const { root, focusGroup } = useWorkbenchLayout.getState();
        const { live } = useBrowserStore.getState();
        const group = walkGroups(root).find(
          ({ active }) => active && live[active]?.visible && live[active].contentsId === contentsId,
        );
        if (!group) return;
        focusGroup(group.id);
        document
          .getElementById(`tabpanel-${group.id}`)
          ?.dispatchEvent(
            new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
          );
      }),
    [],
  );

  return (
    <BrowserPages
      inert={dragging}
      onFocus={(tabId) => {
        const { root, focusGroup } = useWorkbenchLayout.getState();
        const group = walkGroups(root).find((node) => node.active === tabId);
        if (group) focusGroup(group.id);
      }}
    />
  );
}
