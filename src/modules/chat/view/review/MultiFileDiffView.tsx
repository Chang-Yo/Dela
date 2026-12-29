// 多文件改动审阅共用容器：单行纯图标工具栏 + 按需筛选条 + 适配壁纸的垂直折叠流。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FileCode2,
  GitBranch,
  GitCompare,
  RefreshCw,
  Rows2,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { FileChangeDetail, FileChangeSummary } from '../../../../core/protocol/agent';
import { errorMessage } from '../../../../core/protocol/contract';
import { DiffStat } from '../../../../ui/agent/diff-stat';
import { Button } from '../../../../ui/button';
import { CollapsibleChevron } from '../../../../ui/collapsible';
import { Input } from '../../../../ui/input';
import { cn } from '../../../../ui/lib/cn';
import { friendlyError } from '../../../../ui/lib/friendly-error';
import { PanelHeader } from '../../../../ui/panel-header';
import { Skeleton } from '../../../../ui/skeleton';
import { showToast } from '../../../../ui/toast';
import { Tooltip } from '../../../../ui/tooltip';
import { useChatTabSource } from '../chat-source';
import { chatClient } from '../client';
import { ReviewDiffView, type DiffViewStyle } from './pierre-diff';
import type { ReviewFocusTarget } from './tab-id';
import { Centered, ReviewFileIcon, STATUS_TEXT, basenameOf, dirnameOf } from './view-utils';

const EXPAND_ALL_LIMIT = 30;

function FileDiffBody({
  file,
  diffStyle,
  detailQueryKey,
  loadDetail,
}: {
  file: FileChangeSummary;
  diffStyle: DiffViewStyle;
  detailQueryKey: readonly unknown[];
  loadDetail: (file: FileChangeSummary) => Promise<FileChangeDetail>;
}) {
  const detailRead = useQuery({
    queryKey: detailQueryKey,
    queryFn: () => loadDetail(file),
    enabled: file.textDiff,
    staleTime: Infinity,
  });

  if (!file.textDiff) {
    return (
      <div className="bg-inset px-4 py-3 text-xs text-ink-3">
        二进制或非 UTF-8 文件，不提供文本 diff
      </div>
    );
  }
  if (detailRead.error) {
    return (
      <div className="bg-inset px-4 py-3 text-xs text-danger-ink">
        {friendlyError(errorMessage(detailRead.error))}
      </div>
    );
  }
  const detail = detailRead.data;
  if (!detail) {
    return (
      <div aria-label="正在读取差异" className="flex flex-col gap-2 px-4 py-3" role="status">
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
    <div>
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

function FileAccordionSection({
  file,
  open,
  diffStyle,
  detailQueryKey,
  loadDetail,
  onToggle,
  onOpenFile,
}: {
  file: FileChangeSummary;
  open: boolean;
  diffStyle: DiffViewStyle;
  detailQueryKey: readonly unknown[];
  loadDetail: (file: FileChangeSummary) => Promise<FileChangeDetail>;
  onToggle: () => void;
  onOpenFile: () => void;
}) {
  const hasLineCounts = Boolean(file.stat && (file.stat.added > 0 || file.stat.deleted > 0));
  const titlePath = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
  const dir = dirnameOf(file.path);
  const displayName = file.oldPath
    ? `${basenameOf(file.oldPath)} → ${basenameOf(file.path)}`
    : basenameOf(file.path);

  return (
    <section className="border-b border-line" data-review-file={file.path}>
      <div
        className={cn(
          'group/row',
          open && 'sticky top-0 z-10 border-b border-line bg-floating-panel',
        )}
      >
        <div className="flex min-w-0 items-center pr-3 transition-colors duration-fast hover:bg-hover">
          <button
            aria-current={open ? 'true' : undefined}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3 pr-2 text-left outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
            onClick={onToggle}
            title={titlePath}
            type="button"
          >
            <CollapsibleChevron className="text-ink-3" open={open} />
            <ReviewFileIcon path={file.path} />
            <span className="flex min-w-0 flex-1 items-baseline text-sm">
              {dir && <span className="min-w-0 truncate text-ink-3">{dir}/</span>}
              <span
                className={cn(
                  'max-w-full shrink-0 truncate font-medium',
                  file.status === 'deleted' ? 'text-ink-3 line-through' : 'text-ink',
                )}
              >
                {displayName}
              </span>
            </span>
            <span className="ml-2 flex shrink-0 items-center">
              {!file.textDiff ? (
                <span className="text-xs text-ink-3">二进制</span>
              ) : hasLineCounts && file.stat ? (
                <DiffStat counts={file.stat} hideZero />
              ) : (
                <span className="text-xs text-ink-3">{STATUS_TEXT[file.status]}</span>
              )}
            </span>
          </button>
          {file.status !== 'deleted' ? (
            <Tooltip content="在 Dela 中打开">
              <Button
                aria-label={`打开 ${basenameOf(file.path)}`}
                onClick={onOpenFile}
                size="icon-xs"
                variant="ghost"
              >
                <ArrowUpRight />
              </Button>
            </Tooltip>
          ) : (
            <span aria-hidden className="size-6 shrink-0" />
          )}
        </div>
      </div>
      {open && (
        <FileDiffBody
          detailQueryKey={detailQueryKey}
          diffStyle={diffStyle}
          file={file}
          loadDetail={loadDetail}
        />
      )}
    </section>
  );
}

export function MultiFileDiffView({
  sessionId,
  title,
  branch,
  subtitleTitle,
  files,
  warnings,
  loading,
  error,
  emptyText,
  initialPath,
  focusTarget,
  busy = false,
  onRefresh,
  detailQueryKey,
  loadDetail,
}: {
  sessionId: string;
  title: string;
  branch?: string | null;
  subtitleTitle?: string;
  files: FileChangeSummary[];
  warnings: string[];
  loading: boolean;
  error?: string | null;
  emptyText: string;
  /** 首次打开默认展开的文件路径；省略时默认展开首个文本文件。 */
  initialPath?: string;
  /** 复用同一标签时外部点选的目标文件，自动展开并滚动到位。 */
  focusTarget?: ReviewFocusTarget | null;
  busy?: boolean;
  onRefresh?: () => void;
  detailQueryKey: (file: FileChangeSummary) => readonly unknown[];
  loadDetail: (file: FileChangeSummary) => Promise<FileChangeDetail>;
}) {
  const { workbench } = useChatTabSource();
  const listRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string> | null>(null);
  const [handledFocusSeq, setHandledFocusSeq] = useState(0);
  const [diffStyle, setDiffStyle] = useState<DiffViewStyle>('unified');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [textOnly, setTextOnly] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);

  const hasBinaryFiles = files.some((file) => !file.textDiff);
  const normalizedQuery = query.trim().toLowerCase();
  const hasActiveFilter = Boolean(normalizedQuery) || textOnly;
  const filterVisible = searchOpen || hasActiveFilter;
  const visibleFiles = files.filter((file) => {
    if (textOnly && !file.textDiff) return false;
    if (!normalizedQuery) return true;
    return (
      file.path.toLowerCase().includes(normalizedQuery) ||
      Boolean(file.oldPath?.toLowerCase().includes(normalizedQuery))
    );
  });

  const preferredPath =
    (focusTarget && files.some((file) => file.path === focusTarget.path)
      ? focusTarget.path
      : undefined) ??
    (initialPath && files.some((file) => file.path === initialPath) ? initialPath : undefined) ??
    visibleFiles.find((file) => file.textDiff)?.path ??
    visibleFiles[0]?.path ??
    null;

  if (focusTarget && focusTarget.seq !== handledFocusSeq) {
    setHandledFocusSeq(focusTarget.seq);
    const next = new Set(expanded ?? (preferredPath ? [preferredPath] : []));
    next.add(focusTarget.path);
    setExpanded(next);
  }

  const openPaths = expanded ?? new Set(preferredPath ? [preferredPath] : []);
  const expandedVisibleCount = visibleFiles.filter((file) => openPaths.has(file.path)).length;
  const expandableTargets = visibleFiles.filter((file) => file.textDiff);
  const hasExpanded = expandedVisibleCount > 0;

  useEffect(() => {
    const targetPath = focusTarget?.path ?? initialPath;
    if (!targetPath || !listRef.current) return;
    const section = [...listRef.current.querySelectorAll<HTMLElement>('[data-review-file]')].find(
      (node) => node.dataset.reviewFile === targetPath,
    );
    section?.scrollIntoView?.({ block: 'start' });
  }, [focusTarget?.seq, initialPath, files.length]);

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

  const expandAll = () => {
    const pool = expandableTargets.length ? expandableTargets : visibleFiles;
    setExpanded(new Set(pool.slice(0, EXPAND_ALL_LIMIT).map((file) => file.path)));
  };

  const collapseAll = () => {
    setExpanded(new Set());
  };

  const openFile = (path: string) => {
    void chatClient
      .locateFile({ sessionId, path })
      .then((absolute) => workbench.openDocument(absolute, { aside: true }))
      .catch((cause) =>
        showToast({ variant: 'error', title: '打开失败', description: errorMessage(cause) }),
      );
  };

  const closeFilter = () => {
    setQuery('');
    setTextOnly(false);
    setSearchOpen(false);
  };

  const shell = (children: ReactNode) => (
    <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PanelHeader className="px-3" size="sm">
        <GitCompare aria-hidden className="size-4 shrink-0 text-ink-3" />
        <span className="shrink-0 text-sm font-medium text-ink">{title}</span>
        {branch && (
          <span
            className="flex min-w-0 max-w-36 items-center gap-1 rounded-chip bg-inset px-1.5 py-0.5 text-xs text-ink-2"
            title={branch}
          >
            <GitBranch aria-hidden className="size-3 shrink-0 text-ink-3" />
            <span className="truncate">{branch}</span>
          </span>
        )}
        {!loading && !error && (
          <span className="shrink-0 text-xs tabular-nums text-ink-3" title={subtitleTitle}>
            {visibleFiles.length !== files.length
              ? `${visibleFiles.length} / ${files.length}`
              : `${files.length} 个文件`}
          </span>
        )}
        {!loading && !error && hasTotalStat && (
          <DiffStat className="shrink-0" counts={totalStat} hideZero />
        )}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {!loading && !error && files.length > 0 && (
            <>
              <Tooltip content={filterVisible ? '收起筛选' : '筛选文件'}>
                <Button
                  aria-label="筛选文件"
                  aria-pressed={filterVisible}
                  onClick={() => {
                    if (filterVisible) closeFilter();
                    else setSearchOpen(true);
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Search />
                </Button>
              </Tooltip>
              {visibleFiles.length > 0 && (
                <Tooltip
                  content={
                    hasExpanded
                      ? '全部折叠'
                      : visibleFiles.length > EXPAND_ALL_LIMIT
                        ? `展开前 ${EXPAND_ALL_LIMIT} 个文件`
                        : '全部展开'
                  }
                >
                  <Button
                    aria-label={hasExpanded ? '全部折叠' : '全部展开'}
                    onClick={hasExpanded ? collapseAll : expandAll}
                    size="icon-sm"
                    variant="ghost"
                  >
                    {hasExpanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
                  </Button>
                </Tooltip>
              )}
              <Tooltip content={diffStyle === 'unified' ? '分栏对比' : '统一视图'}>
                <Button
                  aria-label={diffStyle === 'unified' ? '分栏对比' : '统一视图'}
                  onClick={() => setDiffStyle((mode) => (mode === 'unified' ? 'split' : 'unified'))}
                  size="icon-sm"
                  variant="ghost"
                >
                  {diffStyle === 'unified' ? <Columns2 /> : <Rows2 />}
                </Button>
              </Tooltip>
            </>
          )}
          {warnings.length > 0 && (
            <Tooltip content={`查看 ${warnings.length} 条读取警告`}>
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
          {onRefresh && (
            <Tooltip content="重新读取改动">
              <Button
                aria-label="刷新改动"
                disabled={busy}
                onClick={() => {
                  setExpanded(null);
                  onRefresh();
                }}
                size="icon-sm"
                variant="ghost"
              >
                <RefreshCw className={busy ? 'animate-spin' : undefined} />
              </Button>
            </Tooltip>
          )}
        </div>
      </PanelHeader>
      {!loading && !error && files.length > 0 && filterVisible && (
        <div
          aria-label="筛选改动文件"
          className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-1.5"
        >
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-control bg-field px-2 shadow-hairline focus-within:shadow-focus">
            <Search aria-hidden className="size-3.5 shrink-0 text-ink-3" />
            <Input
              aria-label="按路径筛选文件"
              autoFocus
              className="h-7 min-w-0 flex-1 px-1"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  closeFilter();
                }
              }}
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
          </div>
          {hasBinaryFiles && (
            <Tooltip content={textOnly ? '显示全部文件' : '仅显示文本文件'}>
              <Button
                aria-label="仅显示文本文件"
                aria-pressed={textOnly}
                onClick={() => setTextOnly((value) => !value)}
                size="icon-sm"
                variant="ghost"
              >
                <FileCode2 />
              </Button>
            </Tooltip>
          )}
          <Tooltip content="关闭筛选">
            <Button aria-label="关闭筛选" onClick={closeFilter} size="icon-xs" variant="ghost">
              <X />
            </Button>
          </Tooltip>
        </div>
      )}
      {warningsOpen && warnings.length > 0 && (
        <div
          aria-label="读取警告"
          className="max-h-28 shrink-0 overflow-auto border-b border-line bg-inset px-4 py-2 text-xs leading-5 text-ink-3"
          role="status"
        >
          {warnings.map((warning, index) => (
            <p key={index}>{warning}</p>
          ))}
        </div>
      )}
      {children}
    </section>
  );

  if (error) {
    return shell(
      <Centered>
        <TriangleAlert aria-hidden className="size-4 text-ink-3" />
        {error}
      </Centered>,
    );
  }
  if (loading) {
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
  }
  if (files.length === 0) return shell(<Centered>{emptyText}</Centered>);
  if (visibleFiles.length === 0) return shell(<Centered>没有匹配的文件</Centered>);

  return shell(
    <div
      aria-label="改动文件列表"
      className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-stable"
      ref={listRef}
    >
      {visibleFiles.map((file) => (
        <FileAccordionSection
          detailQueryKey={detailQueryKey(file)}
          diffStyle={diffStyle}
          file={file}
          key={file.path}
          loadDetail={loadDetail}
          onOpenFile={() => openFile(file.path)}
          onToggle={() => toggleFile(file.path)}
          open={openPaths.has(file.path)}
        />
      ))}
    </div>,
  );
}
