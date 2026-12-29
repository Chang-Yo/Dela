// 未提交改动聚合审阅：全宽垂直折叠流，每个文件点击原地展开内联 diff，按需拉取与缓存。
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  GitBranch,
  GitCompare,
  RefreshCw,
  Rows2,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { FileChangeSummary } from '../../../../core/protocol/agent';
import { DiffStat } from '../../../../ui/agent/diff-stat';
import { Button } from '../../../../ui/button';
import { CollapsibleChevron } from '../../../../ui/collapsible';
import { Input } from '../../../../ui/input';
import { cn } from '../../../../ui/lib/cn';
import { PanelHeader } from '../../../../ui/panel-header';
import { Skeleton } from '../../../../ui/skeleton';
import { showToast } from '../../../../ui/toast';
import { Tooltip } from '../../../../ui/tooltip';
import { errorMessage } from '../../../../core/protocol/contract';
import { friendlyError } from '../../../../ui/lib/friendly-error';
import { useChatTabSource } from '../chat-source';
import { chatClient } from '../client';
import { ReviewDiffView, type DiffViewStyle } from './pierre-diff';
import { Centered, ReviewFileIcon, STATUS_TEXT, basenameOf, dirnameOf } from './view-utils';

const REASON_TEXT = {
  'not-git': '此目录不是 Git 仓库',
  'git-unavailable': '未找到 Git 命令，无法读取改动',
} as const;

const EXPAND_ALL_LIMIT = 20;

function UncommittedFileBody({
  sessionId,
  file,
  diffStyle,
}: {
  sessionId: string;
  file: FileChangeSummary;
  diffStyle: DiffViewStyle;
}) {
  const detailRead = useQuery({
    queryKey: ['chat', 'uncommitted-file', sessionId, file.path, file.oldPath],
    queryFn: () =>
      chatClient.readUncommittedFileChange({
        sessionId,
        path: file.path,
        ...(file.oldPath ? { oldPath: file.oldPath } : {}),
      }),
    enabled: file.textDiff,
    staleTime: Infinity,
  });

  if (!file.textDiff) {
    return (
      <div className="border-t border-line bg-inset px-4 py-3 text-xs text-ink-3">
        二进制或非 UTF-8 文件，不提供文本 diff
      </div>
    );
  }
  if (detailRead.error) {
    return (
      <div className="border-t border-line bg-inset px-4 py-3 text-xs text-danger-ink">
        {friendlyError(errorMessage(detailRead.error))}
      </div>
    );
  }
  const detail = detailRead.data;
  if (!detail) {
    return (
      <div
        aria-label="正在读取差异"
        className="flex flex-col gap-2 border-t border-line bg-surface px-4 py-3"
        role="status"
      >
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }

  const canRenderDiff = Boolean(
    detail.patch || (detail.textDiff && (detail.before !== null || detail.after !== null)),
  );
  return (
    <div className="border-t border-line">
      {detail.note && (
        <p className="flex items-start gap-1.5 border-b border-line bg-inset px-4 py-1.5 text-xs leading-5 text-ink-3">
          <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          {detail.note}
        </p>
      )}
      {canRenderDiff ? (
        <ReviewDiffView
          after={detail.after}
          before={detail.before}
          diffStyle={diffStyle}
          oldPath={detail.oldPath}
          path={detail.path}
          patch={detail.patch}
        />
      ) : (
        <div className="bg-inset px-4 py-3 text-xs text-ink-3">此文件没有可展示的文本差异</div>
      )}
    </div>
  );
}

function UncommittedFileSection({
  sessionId,
  file,
  open,
  diffStyle,
  onToggle,
  onOpenFile,
}: {
  sessionId: string;
  file: FileChangeSummary;
  open: boolean;
  diffStyle: DiffViewStyle;
  onToggle: () => void;
  onOpenFile: () => void;
}) {
  const hasLineCounts = Boolean(file.stat && (file.stat.added > 0 || file.stat.deleted > 0));
  const titlePath = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
  const displayName = file.oldPath
    ? `${basenameOf(file.oldPath)} → ${basenameOf(file.path)}`
    : basenameOf(file.path);

  return (
    <section className="border-b border-line bg-surface" data-review-file={file.path}>
      <div
        className={cn(
          'group/row sticky top-0 z-10 flex items-center bg-surface transition-colors duration-fast hover:bg-hover',
          open && 'bg-inset',
        )}
      >
        <button
          aria-current={open ? 'true' : undefined}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2.5 px-4 py-2 text-left outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          onClick={onToggle}
          title={titlePath}
          type="button"
        >
          <ReviewFileIcon path={file.path} />
          <span
            className={cn(
              'shrink-0 truncate text-sm font-medium',
              file.status === 'deleted' ? 'text-ink-3 line-through' : 'text-ink',
            )}
          >
            {displayName}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{dirnameOf(file.path)}</span>
          <span className="ml-auto flex shrink-0 items-center gap-2.5">
            {!file.textDiff ? (
              <span className="text-xs text-ink-3">二进制</span>
            ) : hasLineCounts && file.stat ? (
              <DiffStat counts={file.stat} hideZero />
            ) : (
              <span className="text-xs text-ink-3">{STATUS_TEXT[file.status]}</span>
            )}
            <CollapsibleChevron className="text-ink-3" open={open} />
          </span>
        </button>
        {file.status !== 'deleted' && (
          <Tooltip content="在 Dela 中打开">
            <Button
              aria-label={`打开 ${basenameOf(file.path)}`}
              className="mr-2 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 focus-visible:opacity-100"
              onClick={onOpenFile}
              size="icon-xs"
              variant="ghost"
            >
              <ArrowUpRight />
            </Button>
          </Tooltip>
        )}
      </div>
      {open && <UncommittedFileBody diffStyle={diffStyle} file={file} sessionId={sessionId} />}
    </section>
  );
}

export function UncommittedReview({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient();
  const { workbench } = useChatTabSource();
  // null 表示采用默认首文件展开；用户主动操作后转为显式集合，刷新时重置。
  const [expanded, setExpanded] = useState<ReadonlySet<string> | null>(null);
  const [diffStyle, setDiffStyle] = useState<DiffViewStyle>('unified');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [textOnly, setTextOnly] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);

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
  const hasBinaryFiles = files.some((file) => !file.textDiff);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleFiles = files.filter((file) => {
    if (textOnly && !file.textDiff) return false;
    if (!normalizedQuery) return true;
    return (
      file.path.toLowerCase().includes(normalizedQuery) ||
      Boolean(file.oldPath?.toLowerCase().includes(normalizedQuery))
    );
  });

  const defaultExpandedPath =
    visibleFiles.find((file) => file.textDiff)?.path ?? visibleFiles[0]?.path ?? null;
  const openPaths = expanded ?? new Set(defaultExpandedPath ? [defaultExpandedPath] : []);
  const anyExpanded = visibleFiles.some((file) => openPaths.has(file.path));

  const totalStat = files.reduce(
    (sum, file) => ({
      added: sum.added + (file.stat?.added ?? 0),
      deleted: sum.deleted + (file.stat?.deleted ?? 0),
    }),
    { added: 0, deleted: 0 },
  );
  const hasTotalStat = totalStat.added > 0 || totalStat.deleted > 0;

  const toggleFile = (path: string) => {
    const next = new Set(openPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
  };

  const toggleExpandAll = () => {
    if (anyExpanded) {
      setExpanded(new Set());
      return;
    }
    const candidates = visibleFiles.filter((file) => file.textDiff);
    const targets = (candidates.length ? candidates : visibleFiles)
      .slice(0, EXPAND_ALL_LIMIT)
      .map((file) => file.path);
    setExpanded(new Set(targets));
  };

  const openFile = (path: string) => {
    void chatClient
      .locateFile({ sessionId, path })
      .then((absolute) => workbench.openDocument(absolute, { aside: true }))
      .catch((cause) =>
        showToast({ variant: 'error', title: '打开失败', description: errorMessage(cause) }),
      );
  };

  const shell = (children: ReactNode) => (
    <section aria-label="工作区改动" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <PanelHeader className="px-3" size="sm">
        <GitCompare aria-hidden className="size-4 shrink-0 text-ink-3" />
        <span className="shrink-0 text-sm font-medium text-ink">工作区改动</span>
        {summary?.branch && (
          <span
            className="flex min-w-0 items-center gap-1 rounded-chip bg-inset px-1.5 py-0.5 text-xs text-ink-2"
            title={summary.branch}
          >
            <GitBranch aria-hidden className="size-3 shrink-0 text-ink-3" />
            <span className="truncate">{summary.branch}</span>
          </span>
        )}
        {summary?.available && (
          <span
            className="shrink-0 text-xs tabular-nums text-ink-3"
            title={summary.repositoryRoot ?? undefined}
          >
            {visibleFiles.length !== files.length
              ? `${visibleFiles.length} / ${files.length} 个文件`
              : `${files.length} 个文件`}
          </span>
        )}
        {summary?.available && hasTotalStat && <DiffStat counts={totalStat} hideZero />}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {summary && summary.warnings.length > 0 && (
            <Tooltip content={`查看 ${summary.warnings.length} 条读取警告`}>
              <Button
                aria-label="查看读取警告"
                aria-pressed={warningsOpen}
                onClick={() => setWarningsOpen((open) => !open)}
                size="icon-sm"
                variant="ghost"
              >
                <TriangleAlert className="text-warning" />
              </Button>
            </Tooltip>
          )}
          {files.length > 0 && (
            <>
              <Tooltip content={searchOpen ? '收起筛选' : '筛选文件'}>
                <Button
                  aria-label="筛选文件"
                  aria-pressed={searchOpen}
                  onClick={() => {
                    setSearchOpen((open) => {
                      if (open) {
                        setQuery('');
                        setTextOnly(false);
                      }
                      return !open;
                    });
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Search />
                </Button>
              </Tooltip>
              <Tooltip content={anyExpanded ? '全部折叠' : '展开全部'}>
                <Button
                  aria-label={anyExpanded ? '全部折叠' : '展开全部'}
                  onClick={toggleExpandAll}
                  size="icon-sm"
                  variant="ghost"
                >
                  {anyExpanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
                </Button>
              </Tooltip>
              <Tooltip content={diffStyle === 'unified' ? '切换为分栏对比' : '切换为统一视图'}>
                <Button
                  aria-label={diffStyle === 'unified' ? '切换为分栏对比' : '切换为统一视图'}
                  onClick={() => setDiffStyle((mode) => (mode === 'unified' ? 'split' : 'unified'))}
                  size="icon-sm"
                  variant="ghost"
                >
                  {diffStyle === 'unified' ? <Columns2 /> : <Rows2 />}
                </Button>
              </Tooltip>
            </>
          )}
          <Tooltip content="重新读取工作区改动">
            <Button
              aria-label="刷新改动"
              disabled={busy}
              onClick={() => {
                setExpanded(null);
                void changes.refetch();
              }}
              size="icon-sm"
              variant="ghost"
            >
              <RefreshCw className={busy ? 'animate-spin' : undefined} />
            </Button>
          </Tooltip>
        </div>
      </PanelHeader>
      {searchOpen && files.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-inset px-3 py-1.5">
          <Search aria-hidden className="size-3.5 shrink-0 text-ink-3" />
          <Input
            aria-label="按路径筛选文件"
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选文件路径…"
            size="sm"
            value={query}
            variant="ghost"
          />
          {query && (
            <Button
              aria-label="清空筛选"
              onClick={() => setQuery('')}
              size="icon-xs"
              variant="ghost"
            >
              <X />
            </Button>
          )}
          {hasBinaryFiles && (
            <Button
              aria-pressed={textOnly}
              onClick={() => setTextOnly((value) => !value)}
              size="xs"
              variant={textOnly ? 'outline' : 'ghost'}
            >
              仅文本
            </Button>
          )}
        </div>
      )}
      {warningsOpen && summary && summary.warnings.length > 0 && (
        <div
          aria-label="读取警告"
          className="max-h-28 shrink-0 overflow-auto border-b border-line bg-inset px-4 py-2 text-xs leading-5 text-ink-3"
          role="status"
        >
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
      <div aria-label="正在读取改动" className="flex flex-col divide-y divide-line" role="status">
        {Array.from({ length: 5 }, (_, index) => (
          <div className="flex items-center gap-3 px-4 py-3" key={index}>
            <Skeleton className="size-4 shrink-0" />
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3.5 w-48" />
          </div>
        ))}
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
  if (visibleFiles.length === 0) return shell(<Centered>没有匹配的文件</Centered>);

  return shell(
    <div
      aria-label="改动文件列表"
      className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-stable"
    >
      {visibleFiles.map((file) => (
        <UncommittedFileSection
          diffStyle={diffStyle}
          file={file}
          key={file.path}
          onOpenFile={() => openFile(file.path)}
          onToggle={() => toggleFile(file.path)}
          open={openPaths.has(file.path)}
          sessionId={sessionId}
        />
      ))}
    </div>,
  );
}
