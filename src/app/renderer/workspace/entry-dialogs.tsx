// 工作区 CRUD 弹窗：新建项目/文件夹/文件、重命名、移动、移除、链接资料。
// 弹窗只负责表单与 workspace:* 通道调用，「成功之后」的动作由接线方经回调接手。
import { useState, type FormEvent } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { Cloud, FolderOpen } from 'lucide-react';
import { exportLibrarySource, sources } from '../../views';
import { Button } from '../../../ui/button';
import { Input } from '../../../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { parseRemoteNodeId } from '../../../modules/remotes/contract';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import { useDocumentDrafts } from '../../../modules/document/view';
import { updateEntry, changeEntries, canMoveEntry, type EntryAction } from './entry-actions';
import { remoteDestination, useRemoteConnections } from '../navigation/remote-connections';
import { showToast } from '../../../ui/toast';
import { NewRemoteProjectDialog } from './remote/NewRemoteProjectDialog';
import { ErrorText } from '../../../ui/error-text';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../../../ui/dialog';
import { Field } from '../../../ui/field';
import { errorMessage } from '../../../core/protocol/contract';

/** Radix Select 的 Item 不接受空串值，「我的内容」（根）用哨兵表示。 */
const ROOT_SELECT_VALUE = '__root__';

export interface EntryDialogRequest {
  action: EntryAction | 'link';
  id: string | null;
  ids?: string[];
  text?: string;
  initialTarget?: string;
}

// promote/import 由接线处直连 entry-actions，永不入弹窗。
const titles: Partial<Record<EntryDialogRequest['action'], string>> = {
  folder: '新建文件夹',
  project: '新建项目',
  note: '新建文件',
  rename: '重命名',
  move: '移动到',
  remove: '移除内容',
  link: '添加到项目',
};

export function titleOf(key: string, client: QueryClient): string {
  const { workspace } = useWorkspaceStore.getState();
  // 远端预览标签的 key 是「项目 id + 远端绝对路径」，条目树里没有它，标题取文件名。
  const remote = parseRemoteNodeId(key);
  if (remote) return remote.path.slice(remote.path.lastIndexOf('/') + 1);
  return (
    workspace.entries.find((e) => e.id === key)?.name ??
    (key.startsWith('source:') ? sources.title(key.slice(7), client) : undefined) ??
    useDocumentDrafts.getState().drafts[key]?.content.title ??
    // 纯磁盘路径标签（Agent 刚产出的文件可能晚于镜像刷新）：镜像没有就直接取路径末段。
    (/[\\/]/.test(key)
      ? key.slice(Math.max(key.lastIndexOf('/'), key.lastIndexOf('\\')) + 1) || key
      : '资料')
  );
}

export function EntryDialogs({
  request,
  onClose,
  onCreated,
  onRemoved,
  onOpenProject,
}: {
  request: EntryDialogRequest | null;
  onClose: () => void;
  onCreated?: (entry: WorkspaceEntry) => void;
  onRemoved?: (liveIds: Set<string>) => void;
  onOpenProject?: (id: string) => void;
}) {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const nameOf = (next: EntryDialogRequest | null) =>
    next?.action === 'rename'
      ? null
      : next?.action === 'note' && next.text !== undefined
        ? '新笔记.md'
        : '';
  const [shownRequest, setShownRequest] = useState(request);
  const [name, setName] = useState(() => nameOf(request));
  const [target, setTarget] = useState(
    request?.action === 'move' ? '' : (request?.initialTarget ?? ''),
  );
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [wizard, setWizard] = useState(false);

  if (request !== shownRequest) {
    setShownRequest(request);
    setName(nameOf(request));
    setTarget(request?.action === 'move' ? '' : (request?.initialTarget ?? ''));
    setModalError(null);
  }

  const needsEntry = Boolean(request?.id && ['rename', 'move', 'remove'].includes(request.action));
  const details = useQuery({
    queryKey: ['workspace', 'inspectEntry', request?.id],
    queryFn: () => workspaceClient.inspectEntry(request!.id!),
    enabled: needsEntry,
  });
  const ids = request?.ids ?? (request?.id ? [request.id] : []);
  const connections = useRemoteConnections();
  const remoteId = details.data?.remoteId;
  const host = remoteId
    ? (remoteDestination(connections[remoteId]) ??
      workspace.entries.find((e) => e.remoteId === remoteId)?.name)
    : undefined;
  const entryName = name ?? details.data?.name ?? '';
  const moveTarget = target === ROOT_SELECT_VALUE ? null : target || details.data?.parentId || null;
  const moving = request?.action === 'move' && Boolean(details.data);
  const destination = useQuery({
    queryKey: ['workspace', 'inspectEntry', moveTarget],
    queryFn: () => workspaceClient.inspectEntry(moveTarget!),
    enabled: moving && Boolean(moveTarget),
  });
  const folders = useQuery({
    queryKey: ['workspace', 'listDirectory', moveTarget],
    queryFn: () => workspaceClient.listDirectory(moveTarget),
    enabled: moving,
  });
  const permanent =
    request?.action === 'remove' &&
    details.data?.kind !== 'project' &&
    Boolean(details.data?.remoteId);

  const projects = workspace.entries.filter((entry) => entry.kind === 'project' && !entry.remoteId);
  let targetProject = workspace.entries.find((entry) => entry.id === target);
  while (targetProject && targetProject.kind !== 'project')
    targetProject = workspace.entries.find((entry) => entry.id === targetProject!.parentId);
  const linkTarget =
    target === '__new__'
      ? target
      : (projects.find((entry) => entry.id === targetProject?.id)?.id ?? '');

  const importFolder = async () => {
    if (!window.dela || busy) return;
    setBusy(true);
    setModalError(null);
    const importAndOpen = async () => {
      const created = await workspaceClient.importProjectFolder();
      if (!created) return;
      await useWorkspaceStore.getState().refresh();
      onClose();
      onOpenProject?.(created.id);
      onCreated?.(created);
    };
    try {
      await importAndOpen();
    } catch (error) {
      setModalError(errorMessage(error));
    }
    setBusy(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!request || busy || !window.dela || (needsEntry && !details.data)) return;
    if (
      request.action === 'promote' ||
      request.action === 'import' ||
      request.action === 'importFolder'
    )
      return;
    setBusy(true);
    setModalError(null);
    const save = async () => {
      let created: WorkspaceEntry | undefined;
      if (request.action === 'rename') await updateEntry(request.id!, { name: entryName });
      else if (request.action === 'move') {
        await changeEntries(ids, 'move', moveTarget);
        onClose();
        return;
      } else if (request.action === 'remove') {
        if (details.data!.kind === 'project') {
          await workspaceClient.remove(request.id!);
          const remaining = (await workspaceClient.state()).entries;
          onRemoved?.(new Set(remaining.map((e) => e.id)));
        } else {
          await changeEntries(ids, 'remove');
          onClose();
          return;
        }
      } else if (request.action === 'link') {
        const sourceId = request.id!.startsWith('source:') ? request.id!.slice(7) : undefined;
        if (!sourceId) throw new Error('请选择来源资料');
        if (!linkTarget) throw new Error('请选择项目');
        let parentId = linkTarget;
        if (linkTarget === '__new__')
          parentId = (
            await workspaceClient.create({ name: entryName, parentId: null, kind: 'project' })
          ).id;
        created = await exportLibrarySource(sourceId, parentId);
      } else if (
        request.action === 'folder' ||
        request.action === 'project' ||
        request.action === 'note'
      )
        created = await workspaceClient.create({
          name: entryName,
          parentId: request.id,
          kind: request.action === 'note' ? 'file' : request.action,
          text: request.text,
        });
      await useWorkspaceStore.getState().refresh();
      onClose();
      if (created) {
        if (created.kind === 'project') onOpenProject?.(created.id);
        onCreated?.(created);
      }
    };
    try {
      await save();
    } catch (error) {
      if (ids.length > 1) {
        onClose();
        showToast({ variant: 'error', title: '批量操作未完成', description: errorMessage(error) });
      } else setModalError(errorMessage(error));
    }
    setBusy(false);
  };

  return (
    <Dialog
      open={request !== null && !wizard}
      onOpenChange={(value) => {
        if (!value && !busy) onClose();
      }}
    >
      <DialogContent
        onPointerDownOutside={(event) => {
          if (request?.action === 'remove' && (permanent || details.data?.kind === 'project')) {
            event.preventDefault();
          }
        }}
      >
        <DialogTitle>
          {permanent ? '永久删除' : request ? (titles[request.action] ?? '') : ''}
          {ids.length > 1 && `（${ids.length} 项）`}
        </DialogTitle>
        <DialogDescription>
          {request?.action === 'remove'
            ? !details.data
              ? '正在读取文件信息…'
              : details.data.kind === 'project'
                ? details.data.remoteId
                  ? '从 Dela 移除项目并删除其全部对话；远程目录与文件保留。'
                  : '从 Dela 移除项目并删除其全部对话；目录与文件保留。'
                : permanent
                  ? '永久删除远程文件或文件夹及其内容，不会进入回收站，无法恢复。'
                  : '将文件或文件夹移至系统回收站。'
            : request?.action === 'link'
              ? '将独立副本写入项目根目录。'
              : request?.action === 'note'
                ? '文件名原样使用，笔记请以 .md 结尾；可用 / 写子路径，如 课程/第一周.md。'
                : request?.action === 'project'
                  ? '新建空项目，或导入电脑上已有的文件夹。'
                  : null}
        </DialogDescription>
        {request?.action === 'remove' && (
          <div className="max-h-48 overflow-y-auto break-all text-sm">
            {host && <p className="font-medium">{host}</p>}
            {ids.map((id) => (
              <p key={id}>
                {parseRemoteNodeId(id)?.path ??
                  workspace.entries.find((item) => item.id === id)?.path ??
                  (id === request.id ? (details.data?.path ?? id) : id)}
              </p>
            ))}
          </div>
        )}
        <form onSubmit={(event) => void submit(event)} className="mt-4 grid gap-4">
          {request?.action === 'move' && (
            <div className="grid gap-2 text-sm">
              <p className="break-all">
                {host && `${host}:`}
                {destination.data?.path ?? '我的文件'}
              </p>
              {destination.data &&
                (!destination.data.remoteId || destination.data.kind !== 'project') && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setTarget(destination.data!.parentId ?? ROOT_SELECT_VALUE)}
                  >
                    上一级
                  </Button>
                )}
              {folders.isPending && <p role="status">正在读取文件夹…</p>}
              <div className="grid max-h-64 gap-1 overflow-y-auto">
                {folders.data
                  ?.filter(
                    (entry) =>
                      entry.kind !== 'file' &&
                      ids.every((id) => canMoveEntry(workspace.entries, id, entry.id)),
                  )
                  .map((entry) => (
                    <Button
                      key={entry.id}
                      type="button"
                      variant="ghost"
                      className="justify-start"
                      onClick={() => setTarget(entry.id)}
                    >
                      <FolderOpen />
                      {entry.name}
                    </Button>
                  ))}
              </div>
            </div>
          )}
          {request?.action === 'link' && (
            <div className="grid gap-2 text-sm">
              项目
              <Select onValueChange={setTarget} value={linkTarget}>
                <SelectTrigger aria-label="目标项目" className="w-full">
                  <SelectValue placeholder="选择项目" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="__new__">新建项目…</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {request &&
            !['move', 'remove'].includes(request.action) &&
            (request.action !== 'link' || target === '__new__') && (
              <Field label="名称">
                <Input
                  autoFocus
                  autoComplete="off"
                  aria-label="名称"
                  required
                  value={entryName}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
            )}
          {request?.action === 'project' && (
            <div className="grid gap-2">
              <div aria-hidden="true" className="flex items-center gap-3 text-xs">
                <span className="h-px flex-1 bg-line" />
                <span className="text-ink-3">或</span>
                <span className="h-px flex-1 bg-line" />
              </div>
              <Button
                disabled={busy}
                onClick={() => void importFolder()}
                type="button"
                variant="secondary"
              >
                <FolderOpen />
                导入已有文件夹
              </Button>
              <Button
                disabled={busy}
                onClick={() => setWizard(true)}
                type="button"
                variant="secondary"
              >
                <Cloud />
                新建远程项目
              </Button>
            </div>
          )}
          {(modalError || details.error || (moving && (folders.error || destination.error))) && (
            <ErrorText>
              {modalError ?? errorMessage(details.error ?? folders.error ?? destination.error)}
            </ErrorText>
          )}
          <div className="flex justify-end gap-2">
            <Button
              autoFocus={request?.action === 'remove'}
              variant="ghost"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={
                busy ||
                (needsEntry && !details.data) ||
                (moving &&
                  (folders.isPending ||
                    Boolean(folders.error || destination.error) ||
                    !ids.every((id) => canMoveEntry(workspace.entries, id, moveTarget)))) ||
                (ids.length > 1 && details.data?.kind === 'project') ||
                (request?.action === 'link' && !linkTarget)
              }
              variant={request?.action === 'remove' ? 'destructive' : undefined}
            >
              {busy
                ? permanent
                  ? '删除中…'
                  : request?.action === 'remove'
                    ? details.data?.kind === 'project'
                      ? '移除中…'
                      : '移动中…'
                    : moving
                      ? '移动中…'
                      : '保存中…'
                : permanent
                  ? '永久删除'
                  : request?.action === 'remove'
                    ? details.data?.kind === 'project'
                      ? '移除项目'
                      : '移至回收站'
                    : moving
                      ? '移动到此文件夹'
                      : '确定'}
            </Button>
          </div>
        </form>
      </DialogContent>
      <NewRemoteProjectDialog
        open={wizard}
        onClose={() => setWizard(false)}
        onImported={(entry) => {
          setWizard(false);
          onClose();
          onOpenProject?.(entry.id);
          onCreated?.(entry);
        }}
      />
    </Dialog>
  );
}
