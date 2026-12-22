import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, NotebookPen, Plus } from 'lucide-react';
import { workspaceClient } from '../../workspace/view';
import type { MomentTarget } from '../../workspace/contract';
import { CommentFloatAction } from '@dela-internal/components/comment-float';
import { CommentInput } from '../../../ui/comment-input';
import { Button } from '@kynthos/ui/Button';
import { menuRow } from '@dela-internal/components/lib/menu-styles';
import { Popover, PopoverContent, PopoverTrigger } from '@kynthos/ui/Popover';
import { showToast } from '@dela-internal/components/toaster';
import { errorMessage } from '@dela-agent/platform/contract';
import { useDocumentDrafts } from './drafts';
import { useMomentSelection } from './moments';

export function MomentActions({
  target,
  quote,
  source,
  editing,
  onEditingChange,
  onDone,
  open: controlledOpen,
  onOpenChange,
}: {
  target: MomentTarget;
  quote: string;
  source: string;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onDone: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const query = useQuery({
    queryKey: ['moments', target],
    queryFn: () => workspaceClient.moments(target),
  });
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = onOpenChange ?? setLocalOpen;
  const [busy, setBusy] = useState(false);
  const projectId = query.data?.projectId;
  const selected = useMomentSelection((state) =>
    projectId ? state.selected[projectId] : undefined,
  );
  const notes = query.data?.notes ?? [];
  const note = notes.find((file) => file.id === selected) ?? notes[0];
  const disabled = !projectId || busy;
  const reason = query.error
    ? errorMessage(query.error)
    : (query.data?.reason ?? (query.isPending ? '正在读取项目…' : '随记'));
  const report = (error: unknown) =>
    showToast({ variant: 'error', title: '随记失败', description: errorMessage(error) });
  const create = async () => {
    const file = await workspaceClient.createMoment(projectId!);
    useMomentSelection.getState().select(projectId!, file.id);
    await query.refetch();
    return file;
  };
  const save = async (comment: string) => {
    if (busy || !projectId) return;
    setBusy(true);
    try {
      const file = note ?? (await create());
      const drafts = useDocumentDrafts.getState();
      await drafts.load(file.id);
      if (drafts.drafts[file.id]) await drafts.load(file.id, 'refresh');
      const current = useDocumentDrafts.getState().drafts[file.id];
      if (!current || current.content.readOnly) throw new Error('笔记无法编辑');
      const excerpt = [
        `> ${source.replace(/[\r\n]/g, ' ')}`,
        '>',
        ...quote.split(/\r?\n/).map((line) => (line ? `> ${line}` : '>')),
      ].join('\n');
      drafts.edit(
        file.id,
        `${current.text}${current.text ? '\n\n' : ''}${excerpt}${comment ? `\n\n${comment}` : ''}\n\n---\n`,
      );
      if (!(await drafts.save(file.id))) {
        onDone();
        throw new Error(
          useDocumentDrafts.getState().drafts[file.id]?.error ?? '保存失败，内容已保留在草稿中',
        );
      }
      useMomentSelection.getState().select(projectId, file.id);
      showToast({ variant: 'success', title: `已保存到 ${file.name}` });
      onDone();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };
  if (editing)
    return (
      <CommentInput
        disabled={busy}
        placeholder="添加备注…"
        onCancel={onDone}
        onSubmit={(comment) => void save(comment)}
      />
    );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void query.refetch();
      }}
    >
      <div className="flex items-center" title={disabled ? reason : note?.name}>
        <CommentFloatAction
          disabled={disabled}
          onClick={() => {
            setOpen(false);
            onEditingChange(true);
          }}
        >
          <NotebookPen className="@max-[320px]:hidden" />
          随记
        </CommentFloatAction>
        <PopoverTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="选择随记笔记"
            aria-expanded={open}
            disabled={disabled}
            onPointerDown={(event) => event.preventDefault()}
          >
            <ChevronDown />
          </Button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        side="top"
        align="end"
        className="flex w-44 flex-col overflow-y-auto p-1"
        data-selection-menu
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <div className="min-h-0 max-h-64 overflow-y-auto" data-slot="moment-list-content">
          {notes.map((file) => (
            <Button
              size="sm"
              variant="ghost"
              key={file.id}
              className={menuRow({
                className:
                  'w-full text-left font-normal focus-visible:-outline-offset-2 *:min-w-0 *:flex-1',
              })}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                useMomentSelection.getState().select(projectId!, file.id);
                setOpen(false);
              }}
            >
              <span className="min-w-0 flex-1 truncate" title={file.name}>
                {file.name}
              </span>
              {file.id === note?.id && <Check className="size-4 shrink-0 text-accent-ink" />}
            </Button>
          ))}
        </div>
        <CommentFloatAction
          className={menuRow({ className: 'w-full justify-start font-normal text-ink' })}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void create()
              .then(() => setOpen(false))
              .catch(report)
              .finally(() => setBusy(false));
          }}
        >
          <Plus />
          新建笔记
        </CommentFloatAction>
      </PopoverContent>
    </Popover>
  );
}
