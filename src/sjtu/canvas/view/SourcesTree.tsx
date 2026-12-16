import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, Columns2, Download, Ellipsis, FileText, FolderOpen, Link2 } from 'lucide-react';
import type { LibraryProps } from '../../../app/module';
import { errorMessage } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/toast';
import { Explorer, type ExplorerItem } from '../../../modules/workspace/view';
import { ConfirmDialog } from '../../../ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../../../ui/dropdown-menu';
import { Button } from '../../../ui/button';
import { compareCanvasTerms, latestTermOf } from '../contract';
import { canvasClient, stateKey, useCanvasState, useLibraryGrouping } from './use-canvas';

const fileManagerName = window.dela?.platform === 'darwin' ? 'Finder' : '资源管理器';

export function SourcesTree({
  expanded,
  onExpand,
  onOpen,
  onOpenToSide,
  selected,
  query,
  onLink,
}: LibraryProps) {
  const queryClient = useQueryClient();
  const canvas = useCanvasState();
  const bySource = useLibraryGrouping((state) => state.bySource);
  const [loading, setLoading] = useState<number[]>([]);
  // 待确认归档的课程 id；课程对象从 canvas 现查，确认时以最新归档态为准。
  const [confirmCourseId, setConfirmCourseId] = useState<number | null>(null);
  const confirmCourse =
    confirmCourseId === null ? undefined : canvas.courses.find((c) => c.id === confirmCourseId);
  const nodes: ExplorerItem[] = [];
  if (bySource) nodes.push({ id: 'canvas', parentId: null, name: 'Canvas', container: true });
  const terms = [...new Set(canvas.courses.map((c) => c.term))].sort(compareCanvasTerms);
  const latestTerm = latestTermOf(canvas.courses);
  const group = bySource ? 'canvas' : null;
  const archive = 'canvas:archive';
  if (canvas.courses.some((course) => course.archived || course.term !== latestTerm))
    nodes.push({ id: archive, parentId: group, name: '往期与归档课程', container: true });
  for (const term of terms)
    nodes.push({
      id: `term:${term}`,
      parentId: term === latestTerm ? group : archive,
      name: term,
      container: true,
    });
  // 「文件」根目录连同课程内子文件夹一并展示：模块没收录的文件只有这里能看到；
  // 与模块重复引用的是同一 source，打开与下载仍走同一条路。
  for (const course of canvas.courses)
    nodes.push({
      id: `course:${course.id}`,
      parentId: course.archived ? archive : `term:${course.term}`,
      name: course.name,
      container: true,
      badge: loading.includes(course.id) ? '…' : !course.archived && course.error ? '!' : undefined,
    });
  for (const item of canvas.items)
    nodes.push({
      id: item.id,
      parentId: item.parentId ?? `course:${item.courseId}`,
      name: item.name,
      container: item.kind === 'folder' || item.kind === 'module',
    });
  let filtered = nodes;
  let effectiveExpanded = expanded;
  if (query.trim()) {
    const keep = new Set(
      nodes
        .filter((n) => n.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
        .map((n) => n.id),
    );
    const parents = new Map(nodes.map((n) => [n.id, n.parentId]));
    for (const id of keep) {
      let parent = parents.get(id);
      while (parent && !keep.has(parent)) {
        keep.add(parent);
        parent = parents.get(parent);
      }
    }
    filtered = nodes.filter((n) => keep.has(n.id));
    effectiveExpanded = [...keep];
  }
  const sync = async (id: number) => {
    if (loading.includes(id)) return;
    setLoading((ids) => [...ids, id]);
    try {
      queryClient.setQueryData(stateKey, await canvasClient.syncCourse(id));
    } catch (cause) {
      showToast({ variant: 'error', title: '同步课程资料失败', description: errorMessage(cause) });
    }
    setLoading((ids) => ids.filter((value) => value !== id));
  };
  const expand = (id: string, open: boolean) => {
    onExpand(id, open);
    if (open && id.startsWith('course:')) {
      const courseId = Number(id.slice(7));
      const course = canvas.courses.find((c) => c.id === courseId);
      // 已归档课程不再自动同步（令牌可能已失效），需要时可手动恢复归档后再同步。
      if (canvas.connected && course && !course.archived && !course.syncedAt) void sync(courseId);
    }
  };
  return (
    <>
      <Explorer
        label="课程资料"
        items={filtered}
        expanded={effectiveExpanded}
        selected={canvas.items.find((i) => `source:${i.sourceId}` === selected)?.id ?? null}
        onExpand={expand}
        onOpenToSide={(id) => {
          const item = canvas.items.find((i) => i.id === id);
          if (item?.sourceId) onOpenToSide(`source:${item.sourceId}`);
        }}
        actions={(node) => {
          const course = canvas.courses.find((c) => `course:${c.id}` === node.id);
          const item = canvas.items.find((i) => i.id === node.id);
          const sourceId = item?.sourceId;
          if (!course && !sourceId) return null;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label={`${node.name} 的操作`}>
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {course ? (
                  <>
                    {course.syncedAt && (
                      <DropdownMenuLabel>
                        更新于 {new Date(course.syncedAt).toLocaleString('zh-CN')}
                      </DropdownMenuLabel>
                    )}
                    {course.error && (
                      <DropdownMenuLabel
                        role="status"
                        className="max-w-64 wrap-anywhere whitespace-pre-line font-normal text-danger"
                      >
                        {course.error}
                      </DropdownMenuLabel>
                    )}
                    <DropdownMenuItem onSelect={() => setConfirmCourseId(course.id)}>
                      <Archive />
                      {course.archived ? '取消归档' : '归档'}
                    </DropdownMenuItem>
                  </>
                ) : (
                  sourceId && (
                    <>
                      <DropdownMenuItem onSelect={() => onOpen(`source:${sourceId}`)}>
                        <FileText />
                        在标签页中打开
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onOpenToSide(`source:${sourceId}`)}>
                        <Columns2 />
                        在另一栏打开
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onLink(`source:${sourceId}`)}>
                        <Link2 />
                        添加到项目
                      </DropdownMenuItem>
                      {item?.kind === 'file' && (
                        <>
                          <DropdownMenuItem
                            onSelect={() => {
                              void canvasClient.reveal(sourceId).catch((cause) =>
                                showToast({
                                  variant: 'error',
                                  title: `打开 ${fileManagerName} 失败`,
                                  description: errorMessage(cause),
                                }),
                              );
                            }}
                          >
                            <FolderOpen />在 {fileManagerName} 中显示
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              void canvasClient.download(sourceId).catch((cause) =>
                                showToast({
                                  variant: 'error',
                                  title: '下载失败',
                                  description: errorMessage(cause),
                                }),
                              );
                            }}
                          >
                            <Download />
                            下载文件
                          </DropdownMenuItem>
                        </>
                      )}
                    </>
                  )
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        }}
        onSelect={(id) => {
          const item = canvas.items.find((i) => i.id === id);
          if (item?.sourceId) onOpen(`source:${item.sourceId}`);
          else expand(id, !expanded.includes(id));
        }}
      />
      {query && filtered.length === 0 && (
        <p className="px-4 py-3 text-xs text-ink-3">已同步资料中没有匹配内容</p>
      )}
      {/* 确认框放在下拉菜单之外：DropdownMenuContent 关闭即卸载，挂在内层会被连同销毁。 */}
      {confirmCourse && (
        <ConfirmDialog
          confirmLabel={confirmCourse.archived ? '取消归档' : '归档'}
          description={
            confirmCourse.archived
              ? '课程将恢复到原学期目录。'
              : '课程将移入「往期与归档课程」，并停止自动同步。'
          }
          onConfirm={() => {
            const wasArchived = confirmCourse.archived;
            setConfirmCourseId(null);
            void canvasClient
              .archiveCourse({ id: confirmCourse.id, archived: !wasArchived })
              .then((state) => {
                queryClient.setQueryData(stateKey, state);
                if (!wasArchived) onExpand(archive, true);
              })
              .catch((cause) =>
                showToast({
                  variant: 'error',
                  title: '归档课程失败',
                  description: errorMessage(cause),
                }),
              );
          }}
          onOpenChange={(open) => !open && setConfirmCourseId(null)}
          open
          title={
            confirmCourse.archived
              ? `取消归档「${confirmCourse.name}」？`
              : `归档「${confirmCourse.name}」？`
          }
        />
      )}
    </>
  );
}
