import { useState, type FormEvent } from 'react';
import { Button } from '../../../ui/button';
import { Input } from '../../../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { errorMessage } from '../../../core/protocol/contract';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import { showToast } from '../../../ui/toast';
import { shuiyuanClient } from './use-shuiyuan';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '../../../ui/dialog';
import { Field } from '../../../ui/field';

/** Radix Select 的 Item 不接受空串值，「我的内容」（根）用哨兵表示。 */
const ROOT_SELECT_VALUE = '__root__';

export function AddToProjectDialog({
  open,
  onClose,
  topicId,
  topicTitle,
}: {
  open: boolean;
  onClose: () => void;
  topicId: number | null;
  topicTitle: string;
}) {
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const refresh = useWorkspaceStore((state) => state.refresh);
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setErrorLocal] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || topicId === null) return;
    setBusy(true);
    setErrorLocal(null);
    const addToProject = async () => {
      let parentId: string | null = target || null;
      if (target === '__new__') {
        if (!name.trim()) throw new Error('请填写项目名称');
        parentId = (
          await workspaceClient.create({
            name: name.trim(),
            parentId: null,
            kind: 'project',
          })
        ).id;
      }
      const file = await shuiyuanClient.exportToProject({
        topicId,
        parentId,
      });
      await refresh();
      showToast({
        variant: 'success',
        title: '已导出 Markdown',
        description: file.name,
      });
      onClose();
      setTarget('');
      setName('');
    };
    try {
      await addToProject();
    } catch (reason) {
      setErrorLocal(errorMessage(reason));
    }
    setBusy(false);
  };

  const containers = entries.filter(
    (entry) => !entry.remoteId && (entry.kind === 'folder' || entry.kind === 'project'),
  );

  return (
    <Dialog onOpenChange={(next) => (next || busy ? undefined : onClose())} open={open}>
      <DialogContent scroll>
        <div className="flex items-start justify-between gap-4">
          <div>
            <DialogTitle>导出到项目</DialogTitle>
            <DialogDescription>
              将「{topicTitle || '该帖子'}」的可见楼层导出为 Markdown 和配套资料。
            </DialogDescription>
          </div>
          <DialogClose />
        </div>
        <form className="mt-4 grid gap-4" onSubmit={(event) => void submit(event)}>
          <Field label="位置">
            <Select
              onValueChange={(value) => setTarget(value === ROOT_SELECT_VALUE ? '' : value)}
              value={target === '' ? ROOT_SELECT_VALUE : target}
            >
              <SelectTrigger aria-label="目标文件夹" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ROOT_SELECT_VALUE}>我的内容</SelectItem>
                {containers.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.name}
                  </SelectItem>
                ))}
                <SelectItem value="__new__">新建项目…</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {target === '__new__' ? (
            <Field label="名称">
              <Input
                aria-label="新项目名称"
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
                required
                value={name}
              />
            </Field>
          ) : null}
          {error ? <p className="text-xs text-danger">{error}</p> : null}
          <div className="flex justify-end">
            <Button disabled={busy} type="submit">
              {busy ? '导出中…' : '导出'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
