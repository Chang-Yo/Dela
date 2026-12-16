import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type KeyboardEvent,
  type CSSProperties,
} from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { FileText, Folder, FolderKanban } from 'lucide-react';
import { cn } from '../../../ui/lib/cn';
import { CollapsibleChevron } from '../../../ui/collapsible';
import { fileIconUrl } from './file-icons';
import { ErrorText } from '../../../ui/error-text';

export interface ExplorerItem {
  gitIgnored?: boolean;
  size?: number;
  modifiedAt?: number;
  id: string;
  parentId: string | null;
  name: string;
  container?: boolean;
  project?: boolean;
  badge?: ReactNode;
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
  accent?: string;
  title?: string;
  readOnly?: boolean;
}

export type ExplorerCommand =
  | 'copy'
  | 'cut'
  | 'paste'
  | 'remove'
  | 'rename'
  | 'open'
  | 'escape'
  | 'copyPath'
  | 'copyRelativePath'
  | 'reveal';
export const explorerFileDragType = 'application/x-dela-files';

export interface ExplorerPending {
  parentId: string | null;
  kind: 'file' | 'folder';
  /** 返回错误文案则输入框保持打开并标红，null 表示成功。 */
  onSubmit: (name: string) => Promise<string | null>;
  onCancel: () => void;
}

const explorerCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function Explorer({
  items,
  expanded,
  selected,
  onExpand,
  onSelect,
  label,
  actions,
  onDragItems,
  dropTarget,
  cut,
  onCommand,
  filtering = false,
  onOpenToSide,
  sortItems = false,
  pending,
  onActivate,
}: {
  items: ExplorerItem[];
  expanded: string[];
  selected: string | null;
  onExpand: (id: string, open: boolean) => void;
  onSelect: (id: string) => void;
  label: string;
  actions?: (item: ExplorerItem, ids: string[], roots: string[]) => ReactNode;
  filtering?: boolean;
  onDragItems?: (ids: string[]) => void;
  dropTarget?: string | null;
  cut?: string[];
  onCommand?: (command: ExplorerCommand, item: ExplorerItem, ids: string[]) => void;
  onOpenToSide?: (id: string) => void;
  sortItems?: false | 'name' | 'type' | 'modifiedAt' | 'size';
  pending?: ExplorerPending | null;
  onActivate?: (id: string) => void;
}) {
  'use no memo';
  const root = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{
    base: string | null;
    anchor: string;
    ids: string[];
  } | null>(null);
  if (selection && selection.base !== selected) setSelection(null);
  // reveal 只展开祖先链；选中行在视口外时滚到可见，否则点了像没反应。
  useEffect(() => {
    if (!selected) return;
    const index = visible.findIndex((row) => row.item.id === selected);
    if (virtualized && index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
    root.current
      ?.querySelector(`[data-tree-index="${index}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected, expanded]);
  const children = useMemo(() => {
    const children = new Map<string | null, ExplorerItem[]>();
    for (const item of items) {
      const group = children.get(item.parentId) ?? [];
      group.push(item);
      children.set(item.parentId, group);
    }
    if (sortItems) {
      for (const group of children.values())
        group.sort((a, b) => {
          const aBranch = Boolean(a.container || children.has(a.id));
          const bBranch = Boolean(b.container || children.has(b.id));
          if (aBranch !== bBranch) return Number(bBranch) - Number(aBranch);
          if (sortItems === 'modifiedAt' || (sortItems === 'size' && !aBranch)) {
            const diff = (b[sortItems] ?? 0) - (a[sortItems] ?? 0);
            if (diff) return diff;
          } else if (sortItems === 'type' && !aBranch) {
            const type = (name: string) => {
              const dot = name.lastIndexOf('.');
              return dot > 0 ? name.slice(dot + 1) : '';
            };
            const diff = explorerCollator.compare(type(a.name), type(b.name));
            if (diff) return diff;
          }
          return explorerCollator.compare(a.name, b.name);
        });
    }
    return children;
  }, [items, sortItems]);
  const open = useMemo(() => new Set(expanded), [expanded]);
  const visible = useMemo(() => {
    const rows: { item: ExplorerItem; level: number }[] = [];
    const visited = new Set<string>();
    const walk = (parentId: string | null, level: number) => {
      for (const item of children.get(parentId) ?? []) {
        if (visited.has(item.id)) continue;
        visited.add(item.id);
        rows.push({ item, level });
        if (open.has(item.id)) walk(item.id, level + 1);
      }
    };
    walk(null, 1);
    return rows;
  }, [children, open]);
  const getItemKey = useCallback((index: number) => visible[index]!.item.id, [visible]);
  const pendingAt = pending
    ? pending.parentId === null
      ? { index: 0, level: 1 }
      : (() => {
          const index = visible.findIndex((v) => v.item.id === pending.parentId);
          return index < 0
            ? { index: 0, level: 1 }
            : { index: index + 1, level: visible[index]!.level + 1 };
        })()
    : null;
  const pendingAnchor = pendingAt ? Math.min(pendingAt.index, visible.length - 1) : -1;
  const virtualized = visible.length > 100;
  const [scrollMargin, setScrollMargin] = useState(0);
  const [rowHeight, setRowHeight] = useState(24);
  const scrollElement = () => {
    let element = root.current?.parentElement ?? null;
    while (element && !/(auto|scroll)/.test(getComputedStyle(element).overflowY))
      element = element.parentElement;
    return element;
  };
  // 有意保留手写 useMemo：虚拟列表库不受 React Compiler 接手，Explorer 已退出自动 memo。
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: scrollElement,
    estimateSize: () => rowHeight,
    getItemKey,
    scrollMargin,
    overscan: 8,
    enabled: virtualized,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      return pendingAnchor >= 0
        ? [...new Set([...indices, pendingAnchor])].sort((a, b) => a - b)
        : indices;
    },
  });
  useEffect(() => {
    if (virtualized && pendingAnchor >= 0)
      virtualizer.scrollToIndex(pendingAnchor, { align: 'auto' });
  }, [pendingAnchor, virtualized]);
  useLayoutEffect(() => {
    if (!virtualized || !root.current) return;
    const element = scrollElement();
    if (!element) return;
    const measure = () => {
      if (!root.current) return;
      const spacing = Number.parseFloat(
        getComputedStyle(root.current).getPropertyValue('--spacing'),
      );
      const rootStyle = getComputedStyle(root.current);
      const token = rootStyle.getPropertyValue('--spacing').trim();
      const unit = token.endsWith('rem')
        ? Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
        : 1;
      if (Number.isFinite(spacing)) setRowHeight(spacing * unit * 6);
      setScrollMargin(
        root.current.getBoundingClientRect().top -
          element.getBoundingClientRect().top +
          element.scrollTop,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (root.current.parentElement) observer.observe(root.current.parentElement);
    return () => observer.disconnect();
  }, [virtualized, items]);
  const virtualRows = virtualizer.getVirtualItems();
  const rendered = virtualized
    ? virtualRows.map((row) => ({ ...visible[row.index]!, index: row.index, start: row.start }))
    : visible.map((row, index) => ({ ...row, index, start: 0 }));
  const pendingFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    const element = root.current?.querySelector<HTMLElement>(
      `[data-tree-index="${pendingFocus.current}"]`,
    );
    if (element) {
      element.focus();
      pendingFocus.current = null;
    }
  });
  const parentOf = useMemo(() => new Map(items.map((item) => [item.id, item.parentId])), [items]);
  const trailOf = (id: string | null): string[] => {
    const chain: string[] = [];
    for (let current = id; current; current = parentOf.get(current) ?? null) chain.unshift(current);
    return chain;
  };
  const selectedTrail = new Set<string>();
  for (
    let current: string | null | undefined = selected;
    current;
    current = parentOf.get(current) ?? null
  ) {
    if (selectedTrail.has(current)) break;
    selectedTrail.add(current);
  }
  const typeahead = useRef({ query: '', at: 0 });
  const selectable = (item: ExplorerItem) => !item.readOnly && !item.project;
  const chosen = new Set(selection?.ids ?? (selected ? [selected] : []));
  const selectedItems = visible.filter(({ item }) => chosen.has(item.id) && selectable(item));
  // 文件夹和子项同时选中时，只操作最外层的文件夹。
  const selectedIds = new Set(selectedItems.map(({ item }) => item.id));
  const roots = selectedItems
    .filter(({ item }) => !trailOf(item.parentId).some((id) => selectedIds.has(id)))
    .map(({ item }) => item.id);
  const selectionIds = [...selectedIds];
  // 筛选时显示的父目录可能还包含看不见的文件，不随范围选择或全选加入。
  const inRange = (item: ExplorerItem) => selectable(item) && !(filtering && item.container);
  const extend = (index: number, range: boolean, toggle: boolean, from?: string) => {
    const item = visible[index]!.item;
    if (!selectable(item)) return;
    const anchor = selection?.anchor ?? from ?? selected ?? item.id;
    const start = visible.findIndex((row) => row.item.id === anchor && selectable(row.item));
    const ids = new Set(toggle ? selectedIds : []);
    if (range && start >= 0) {
      for (const row of visible.slice(Math.min(start, index), Math.max(start, index) + 1))
        if (inRange(row.item)) ids.add(row.item.id);
    } else if (ids.has(item.id)) ids.delete(item.id);
    else ids.add(item.id);
    setSelection({ base: selected, anchor: range && start >= 0 ? anchor : item.id, ids: [...ids] });
  };
  const focusItem = (index: number) => {
    pendingFocus.current = index;
    if (virtualized) virtualizer.scrollToIndex(index, { align: 'auto' });
    const element = root.current?.querySelector<HTMLElement>(`[data-tree-index="${index}"]`);
    if (element) {
      element.focus();
      pendingFocus.current = null;
    }
  };
  const keyDown = (event: KeyboardEvent, index: number, item: ExplorerItem, branch: boolean) => {
    if (event.nativeEvent.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    if (onCommand) {
      const key = event.key.toLowerCase();
      if (mod && key === 'enter' && !branch && onOpenToSide) {
        event.preventDefault();
        onOpenToSide(item.id);
        return;
      }
      let command: ExplorerCommand | undefined;
      if (event.shiftKey && event.altKey) {
        if (event.code === 'KeyC' || key === 'c') command = mod ? 'copyRelativePath' : 'copyPath';
        if (event.code === 'KeyR' || key === 'r') command = 'reveal';
      } else if (mod) {
        if (key === 'c') command = 'copy';
        if (key === 'x') command = 'cut';
        if (key === 'v') command = 'paste';
        if (event.metaKey && key === 'backspace') command = 'remove';
      } else if (key === 'delete') command = 'remove';
      else if (key === 'f2') command = 'rename';
      else if (key === 'escape') command = 'escape';
      if (mod && key === 'a') {
        event.preventDefault();
        setSelection({
          base: selected,
          anchor: item.id,
          ids: visible.filter((row) => inRange(row.item)).map((row) => row.item.id),
        });
        return;
      }
      if (command) {
        event.preventDefault();
        if (command === 'escape') setSelection(null);
        if (command === 'remove' || command === 'cut' || command === 'copy') {
          if (!selectable(item)) return;
          if (selection && !roots.length) return;
          onCommand(command, item, selection ? roots : [item.id]);
        } else if (command === 'copyPath' || command === 'copyRelativePath') {
          if (selection && selectionIds.length) onCommand(command, item, selectionIds);
          else onCommand(command, item, [item.id]);
        } else onCommand(command, item, [item.id]);
        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        extend(index, event.shiftKey, true);
        return;
      }
      if (event.key === 'Enter' && selectedIds.size > 1) {
        event.preventDefault();
        onCommand('open', item, selectionIds);
        return;
      }
    }
    let target = index;
    if (event.key === 'ArrowDown') target = Math.min(visible.length - 1, index + 1);
    else if (event.key === 'ArrowUp') target = Math.max(0, index - 1);
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = visible.length - 1;
    else if (event.key === 'ArrowRight') {
      if (branch && !open.has(item.id)) onExpand(item.id, true);
      else if (branch && visible[index + 1]?.item.parentId === item.id) target = index + 1;
    } else if (event.key === 'ArrowLeft') {
      if (branch && open.has(item.id)) onExpand(item.id, false);
      else {
        const parent = visible.findIndex((v) => v.item.id === item.parentId);
        if (parent >= 0) target = parent;
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      setSelection(null);
      onSelect(item.id);
    } else if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.nativeEvent.isComposing
    ) {
      const now = event.timeStamp;
      const query =
        now - typeahead.current.at < 700 ? typeahead.current.query + event.key : event.key;
      typeahead.current = { query, at: now };
      const lower = query.toLocaleLowerCase();
      const next = [...visible.slice(index + 1), ...visible.slice(0, index + 1)].findIndex(
        ({ item: candidate }) => candidate.name.toLocaleLowerCase().startsWith(lower),
      );
      if (next < 0) return;
      target = (index + 1 + next) % visible.length;
    } else return;
    event.preventDefault();
    if (onCommand && target !== index) {
      if (event.shiftKey) extend(target, true, mod, item.id);
      else {
        const id = visible[target]!.item.id;
        setSelection({ base: selected, anchor: id, ids: [id] });
      }
    }
    focusItem(target);
  };
  return (
    <div
      ref={root}
      role="tree"
      aria-multiselectable={onCommand ? true : undefined}
      onBlur={(event) => {
        if (event.relatedTarget?.contains(event.currentTarget)) setSelection(null);
      }}
      aria-label={label}
      className="mx-1.5 grid min-w-0 content-start gap-0 py-1"
      style={
        virtualized
          ? {
              position: 'relative',
              display: 'block',
              height: `calc(${virtualizer.getTotalSize()}px + 0.5rem)`,
            }
          : undefined
      }
    >
      {pending && visible.length === 0 && pendingAt && (
        <PendingRow key="pending" pending={pending} level={pendingAt.level} />
      )}
      {rendered.map(({ item, level, index, start }) => {
        const branch = Boolean(item.container || children.has(item.id));
        // 目录行默认不画 folder 图标（折叠箭头已表达）；项目行与带强调色的行例外。
        const fileIcon = !branch && !item.icon ? fileIconUrl(item.name) : null;
        const Icon = item.icon ?? (item.project ? FolderKanban : branch ? Folder : FileText);
        const showIcon = !branch || item.project || item.accent !== undefined;
        const accent = item.accent ? { color: item.accent } : undefined;
        const ancestors = trailOf(item.parentId);
        const dropRegion =
          dropTarget != null && (dropTarget === item.id || ancestors.includes(dropTarget));
        const ids = selectedIds.has(item.id) ? selectionIds : [item.id];
        const targets = selectedIds.has(item.id) ? roots : ids;
        const marked = chosen.has(item.id);
        return (
          <div
            key={item.id}
            data-index={index}
            className="min-w-0"
            ref={virtualized ? virtualizer.measureElement : undefined}
            style={
              virtualized
                ? {
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 0,
                    transform: `translateY(calc(${start - scrollMargin}px + 0.25rem))`,
                  }
                : undefined
            }
          >
            {pending && pendingAt?.index === index && (
              <PendingRow pending={pending} level={pendingAt.level} />
            )}
            <div
              role="treeitem"
              data-tree-index={index}
              data-drop-folder={
                onDragItems ? (branch ? item.id : (item.parentId ?? '')) : undefined
              }
              aria-posinset={(children.get(item.parentId) ?? []).indexOf(item) + 1}
              aria-setsize={children.get(item.parentId)?.length}
              aria-label={item.name}
              aria-level={level}
              aria-expanded={branch ? open.has(item.id) : undefined}
              aria-selected={marked}
              tabIndex={
                selected === item.id ||
                (!visible.some((v) => v.item.id === selected) && index === 0)
                  ? 0
                  : -1
              }
              onKeyDown={(event) => {
                if (event.target === event.currentTarget) keyDown(event, index, item, branch);
              }}
              draggable={onDragItems && !item.readOnly}
              onDragStart={(event) => {
                if (!onDragItems) return;
                event.dataTransfer.effectAllowed = 'copyMove';
                event.dataTransfer.setData('application/x-dela-entry', item.id);
                if (
                  !branch &&
                  (!selectedIds.has(item.id) || selectedItems.every((row) => !row.item.container))
                )
                  event.dataTransfer.setData(explorerFileDragType, ids.join('\n'));
                event.dataTransfer.setData('text/plain', item.name);
                onDragItems(targets);
              }}
              onDragEnd={() => onDragItems?.([])}
              onClick={(event) => {
                event.currentTarget.focus();
                if (onCommand && (event.ctrlKey || event.metaKey || event.shiftKey)) {
                  extend(index, event.shiftKey, event.ctrlKey || event.metaKey);
                  return;
                }
                if (onCommand) setSelection({ base: selected, ids: [item.id], anchor: item.id });
                if (event.altKey && onOpenToSide) onOpenToSide(item.id);
                else onSelect(item.id);
              }}
              onDoubleClick={(event) => {
                if (!branch && !event.shiftKey && !event.ctrlKey && !event.metaKey)
                  onActivate?.(item.id);
              }}
              onContextMenu={(event) => {
                const trigger = event.currentTarget.querySelector<HTMLButtonElement>(
                  '[data-slot="dropdown-menu-trigger"]',
                );
                if (trigger) {
                  event.preventDefault();
                  if (onCommand && !marked)
                    setSelection({ base: selected, ids: [item.id], anchor: item.id });
                  trigger.focus();
                  trigger.dispatchEvent(
                    new KeyboardEvent('keydown', {
                      key: 'ArrowDown',
                      bubbles: true,
                      cancelable: true,
                    }),
                  );
                }
              }}
              className={cn(
                'group isolate relative flex h-6 min-w-0 cursor-default items-center gap-1 rounded-chip pr-1 text-sm outline-none before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-chip before:transition-colors focus-visible:inset-ring-2 focus-visible:inset-ring-accent',
                cut?.includes(item.id) && 'opacity-50',
                marked
                  ? 'before:bg-selected font-medium text-ink'
                  : 'text-ink-2 hover:text-ink hover:before:bg-hover-strong',
                dropRegion && 'rounded-none bg-accent-tint text-ink',
              )}
              style={
                {
                  paddingLeft: `calc(var(--spacing) * ${2 + (level - 1) * 4})`,
                } as CSSProperties
              }
            >
              {Array.from({ length: level - 1 }, (_, guide) => (
                <span
                  key={guide}
                  aria-hidden
                  className={cn(
                    'absolute inset-y-0 w-px -translate-x-1/2',
                    selectedTrail.has(ancestors[guide] ?? '') ? 'bg-line-strong' : 'bg-line',
                  )}
                  style={{ left: `calc(var(--spacing) * ${4 + guide * 4})` }}
                />
              ))}
              {branch && (
                <button
                  type="button"
                  aria-label={`${open.has(item.id) ? '收起' : '展开'} ${item.name}`}
                  tabIndex={-1}
                  className="grid size-4 shrink-0 place-items-center"
                  onClick={(event) => {
                    event.stopPropagation();
                    onExpand(item.id, !open.has(item.id));
                  }}
                >
                  <CollapsibleChevron open={open.has(item.id)} />
                </button>
              )}
              {showIcon &&
                (fileIcon ? (
                  <span className="grid size-4 shrink-0 place-items-center">
                    <img alt="" className="size-3.5" draggable={false} src={fileIcon} />
                  </span>
                ) : (
                  <Icon
                    className={cn('size-4 shrink-0 text-ink-3', branch && 'mr-1')}
                    strokeWidth={1.8}
                    style={accent}
                  />
                ))}
              <span
                className={cn('min-w-0 flex-1 truncate', item.gitIgnored && 'text-ink-3')}
                title={item.title ?? item.name}
              >
                {item.name}
              </span>
              {item.badge && <span className="text-xs tabular-nums text-ink-3">{item.badge}</span>}
              {actions && (
                <span
                  className={cn(
                    'pointer-events-none absolute right-1 flex items-center rounded-chip opacity-0 transition-opacity duration-base',
                    'group-hover:pointer-events-auto group-hover:opacity-100',
                    'group-focus-within:pointer-events-auto group-focus-within:opacity-100',
                    'has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100',
                    'max-md:pointer-events-auto max-md:opacity-100',
                    marked ? 'bg-selected' : 'bg-hover-strong',
                  )}
                  onClick={(event) => event.stopPropagation()}
                >
                  {actions(item, ids, targets)}
                </span>
              )}
            </div>
            {pending && pendingAt?.index === visible.length && index === visible.length - 1 && (
              <PendingRow pending={pending} level={pendingAt.level} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function PendingRow({ pending, level }: { pending: ExplorerPending; level: number }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // Esc 与回车之后都会触发 blur：已经处理过的这一轮不再重复提交或取消。
  const settled = useRef(false);
  const submit = async () => {
    if (busy.current || settled.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      settled.current = true;
      pending.onCancel();
      return;
    }
    busy.current = true;
    const failure = await pending.onSubmit(trimmed);
    busy.current = false;
    if (failure === null) settled.current = true;
    else setError(failure);
  };
  const Icon = pending.kind === 'folder' ? Folder : FileText;
  return (
    <div
      className="relative grid min-w-0 gap-0.5 py-0.5 pr-1"
      style={{ paddingLeft: `calc(var(--spacing) * ${6 + (level - 1) * 4})` }}
    >
      <div className="flex min-w-0 items-center gap-1">
        <Icon className="mr-1 size-4 shrink-0 text-ink-3" strokeWidth={1.8} />
        <input
          autoFocus
          aria-label={pending.kind === 'folder' ? '新文件夹名称' : '新文件名称'}
          aria-invalid={error !== null}
          aria-describedby={error ? 'explorer-pending-error' : undefined}
          className={cn(
            'h-6 min-w-0 flex-1 rounded-chip border bg-surface px-1.5 text-sm text-ink outline-none',
            error ? 'border-danger focus:border-danger' : 'border-accent',
          )}
          spellCheck={false}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              void submit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              settled.current = true;
              pending.onCancel();
            }
          }}
          onBlur={() => void submit()}
        />
      </div>
      {error && (
        <ErrorText className="ml-5" id="explorer-pending-error">
          {error}
        </ErrorText>
      )}
    </div>
  );
}
