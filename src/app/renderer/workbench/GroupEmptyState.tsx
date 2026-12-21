import { FilePlus2, LayoutGrid, SquarePen } from 'lucide-react';
import { useEntryDialog } from '../workspace/entry-dialog-store';
import { useWorkbenchLayout } from './layout-store';
import { Button } from '@dela-agent/ui/button';
import { EmptyState } from '@dela-agent/ui/empty-state';

export function GroupEmptyState({
  locked,
  onNewChat,
}: {
  locked?: boolean;
  onNewChat: () => void;
}) {
  const projectId = useWorkbenchLayout((s) => s.projectId);
  return (
    <EmptyState
      action={
        !locked && (
          <div className="flex flex-wrap items-center justify-center gap-1">
            <Button
              onClick={() =>
                useEntryDialog.getState().open({ action: 'note', id: projectId, text: '' })
              }
              size="sm"
              variant="ghost"
            >
              <FilePlus2 />
              新建笔记
            </Button>
            <Button onClick={onNewChat} size="sm" variant="ghost">
              <SquarePen />
              新建对话
            </Button>
          </div>
        )
      }
      className="min-h-0 flex-1 @max-[180px]:[&>svg]:size-5 @max-[180px]:[&>p:first-of-type]:max-w-full @max-[180px]:[&>p:first-of-type]:truncate @max-[180px]:[&>p:first-of-type]:text-xs @max-[280px]:[&>p:nth-of-type(2)]:hidden"
      description={
        locked ? '可拖入标签，或点击右上角的锁图标解除锁定' : '从左侧选择文件，或拖动标签到此组'
      }
      icon={LayoutGrid}
      title={locked ? '此标签组已锁定' : '此组没有打开的标签'}
    />
  );
}
