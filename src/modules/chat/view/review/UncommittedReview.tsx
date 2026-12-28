// 未提交改动聚合审阅：会话工作目录相对 Git HEAD 的净变化（含未跟踪文件）。
// 数据按请求时点重算、会随工作区过期，因此提供手动刷新而不轮询；已查看文件仅在当前面板缓存，刷新后失效。
import { useState, type ReactNode } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch, GitCompare, RefreshCw, TriangleAlert } from 'lucide-react';
import type { FileChangeDetail } from '../../../../core/protocol/agent';
import { chatClient } from '../client';
import { DiffScroller, PatchDiffView } from './pierre-diff';
import { FileIcon } from '../../../../ui/file-icon';
import { Centered, STATUS_TEXT, basenameOf, dirnameOf } from './view-utils';
import { Button } from '../../../../ui/button';
import { Tooltip } from '../../../../ui/tooltip';
import { PanelHeader } from '../../../../ui/panel-header';
import { PanelToggle } from '../../../../ui/panel-toggle';
import { Skeleton } from '../../../../ui/skeleton';
import { errorMessage } from '../../../../core/protocol/contract';
import { friendlyError } from '../../../../ui/lib/friendly-error';

const REASON_TEXT = {
  'not-git': '此目录不是 Git 仓库',
  'git-unavailable': '未找到 Git 命令，无法读取改动',
} as const;

type ReviewDetail = Omit<FileChangeDetail, 'before' | 'after'>;
type CachedDetail = { detail: ReviewDetail; bytes: number };
// 按 UTF-16 序列化长度估算缓存体积，控制反复切换大文件时保留的文本量。
const CACHE_BYTE_LIMIT = 16 * 1024 * 1024;

export function UncommittedReview({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const changes = useQuery({
    queryKey: ['chat', 'uncommitted', sessionId],
    queryFn: () => {
      queryClient.removeQueries({ queryKey: ['chat', 'uncommitted-file', sessionId] });
      return chatClient.readUncommittedChanges(sessionId);
    },
    gcTime: 0,
  });
  const busy = changes.isFetching;
  const summary = busy ? undefined : changes.data;
  const files = summary?.files ?? [];
  const selected = files.some((file) => file.path === picked) ? picked : (files[0]?.path ?? null);
  const detailRead = useQuery({
    queryKey: ['chat', 'uncommitted-file', sessionId, selected],
    queryFn:
      summary?.available && selected
        ? async () => {
            const value = await chatClient.readUncommittedFileChange({
              sessionId,
              path: selected,
            });
            const detail: ReviewDetail = {
              path: value.path,
              status: value.status,
              beforeBytes: value.beforeBytes,
              afterBytes: value.afterBytes,
              textDiff: value.textDiff,
              patch: value.patch,
              note: value.note,
            };
            const bytes = JSON.stringify(detail).length * 2;
            const queryCache = queryClient.getQueryCache();
            const cached = queryCache
              .findAll({ queryKey: ['chat', 'uncommitted-file', sessionId] })
              .filter((query) => query.state.data !== undefined)
              .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt);
            let total = cached.reduce(
              (sum, query) => sum + (query.state.data as CachedDetail).bytes,
              0,
            );
            for (const query of cached) {
              if (total + bytes <= CACHE_BYTE_LIMIT) break;
              total -= (query.state.data as CachedDetail).bytes;
              queryCache.remove(query);
            }
            return { detail, bytes };
          }
        : skipToken,
    select: (cached) => cached.detail,
    staleTime: Infinity,
  });
  const detail = detailRead.data;
  const detailError = detailRead.error ? friendlyError(errorMessage(detailRead.error)) : null;

  const shell = (children: ReactNode) => (
    <section aria-label="工作区改动" className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <PanelHeader size="sm">
        {files.length > 0 && (
          <PanelToggle
            collapsed={!sidebarOpen}
            controlsId="uncommitted-files"
            label="改动文件列表"
            onToggle={() => setSidebarOpen((open) => !open)}
          />
        )}
        <GitCompare aria-hidden className="size-4 shrink-0 text-ink-3" />
        <span className="shrink-0 text-sm font-medium">工作区改动</span>
        {summary?.branch && (
          <span
            className="flex min-w-0 items-center gap-1 text-xs text-ink-3"
            title={summary.branch}
          >
            <GitBranch aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{summary.branch}</span>
          </span>
        )}
        <span
          className="min-w-0 truncate text-xs text-ink-3"
          title={summary?.repositoryRoot ?? undefined}
        >
          {summary?.available ? `${files.length} 个文件` : ''}
        </span>
        <Tooltip content="重新读取工作区改动">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="刷新改动"
            className="ml-auto"
            disabled={busy}
            onClick={() => void changes.refetch()}
          >
            <RefreshCw className={busy ? 'animate-spin' : undefined} />
          </Button>
        </Tooltip>
      </PanelHeader>
      {summary && summary.warnings.length > 0 && (
        <div
          aria-label="读取警告"
          className="max-h-32 shrink-0 overflow-auto border-b border-line px-3 py-2 text-xs leading-5 text-ink-3"
          role="status"
        >
          <p>部分改动未能完整读取：</p>
          {summary.warnings.map((warning, index) => (
            <p key={index}>{warning}</p>
          ))}
        </div>
      )}
      {children}
    </section>
  );

  if (changes.error && !busy)
    return shell(
      <Centered>
        <TriangleAlert aria-hidden className="size-4 text-ink-3" />
        {friendlyError(errorMessage(changes.error))}
      </Centered>,
    );
  if (!summary)
    return shell(
      <div aria-label="正在读取改动" className="flex min-h-0 flex-1" role="status">
        <div className="flex w-60 max-w-1/2 shrink-0 flex-col gap-2 border-r border-line p-3 @max-lg:hidden">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton className="h-6 w-full" key={index} />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2.5 p-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </div>,
    );
  if (!summary.available)
    return shell(<Centered>{REASON_TEXT[summary.reason ?? 'not-git']}</Centered>);
  if (files.length === 0)
    return shell(
      <Centered>
        {summary.warnings.length > 0
          ? '无法确认工作区是否存在未提交的改动'
          : '工作区没有未提交的改动'}
      </Centered>,
    );

  return shell(
    <div className="relative flex min-h-0 flex-1">
      {sidebarOpen && (
        <>
          <div
            aria-hidden="true"
            className="hidden @max-lg:absolute @max-lg:inset-0 @max-lg:z-10 @max-lg:block @max-lg:bg-scrim"
            onMouseDown={() => setSidebarOpen(false)}
          />
          <aside
            aria-label="改动文件列表"
            className="w-60 max-w-1/2 shrink-0 overflow-y-auto border-r border-line py-1 @max-lg:absolute @max-lg:inset-y-0 @max-lg:left-0 @max-lg:z-20 @max-lg:max-w-[85%] @max-lg:bg-surface @max-lg:shadow-overlay"
            id="uncommitted-files"
          >
            {files.map((file) => (
              <button
                aria-current={selected === file.path ? 'true' : undefined}
                className={`flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors duration-fast hover:bg-hover ${
                  selected === file.path ? 'bg-hover' : ''
                }`}
                key={file.path}
                onClick={() => setPicked(file.path)}
                title={file.path}
                type="button"
              >
                <FileIcon path={file.path} />
                <span className="shrink-0 truncate">{basenameOf(file.path)}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-ink-3">
                  {dirnameOf(file.path)}
                </span>
                <span className="shrink-0 text-xs text-ink-3">{STATUS_TEXT[file.status]}</span>
              </button>
            ))}
          </aside>
        </>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {detailError ? (
          <Centered>{detailError}</Centered>
        ) : detail ? (
          <>
            <div className="flex shrink-0 items-center gap-2 px-3 py-2">
              <span className="min-w-0 truncate text-sm font-medium">
                {basenameOf(detail.path)}
              </span>
              <span className="shrink-0 text-xs text-ink-3">· {STATUS_TEXT[detail.status]}</span>
              {detail.note && (
                <span className="min-w-0 truncate text-xs text-ink-3">{detail.note}</span>
              )}
            </div>
            {detail.patch ? (
              <DiffScroller>
                <PatchDiffView patch={detail.patch} />
              </DiffScroller>
            ) : (
              <Centered>此文件没有可展示的文本差异</Centered>
            )}
          </>
        ) : (
          <div aria-label="正在读取差异" className="flex flex-col gap-2.5 p-4" role="status">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        )}
      </div>
    </div>,
  );
}
