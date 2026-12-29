import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { SearchQuery } from '@codemirror/search';
import type { EditorView } from '@codemirror/view';
import { useDebounce } from 'use-debounce';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CaseSensitive,
  ChevronDown,
  Ellipsis,
  Regex,
  Replace,
  ReplaceAll,
  WholeWord,
  X,
} from 'lucide-react';
import { Button } from '../../../ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../ui/dropdown-menu';
import { Input } from '../../../ui/input';
import { cn } from '../../../ui/lib/cn';
import { showToast } from '../../../ui/toast';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip';
import { useDocumentFind } from './DocumentToolbar';
import { useContentLoader } from './loader';
import { findInEditor } from './editor-find';
import { findInMarkdown } from './markdown-find';
import type { PdfFind } from './PdfReader';

const options = [
  ['caseSensitive', '区分大小写', CaseSensitive],
  ['wholeWord', '全字匹配', WholeWord],
  ['regexp', '使用正则表达式', Regex],
] as const;

const box = 'flex h-7 min-w-0 items-center gap-0.5 rounded-control bg-field px-1';
const fieldBorder = 'shadow-hairline focus-within:shadow-focus';

export type FindCount = { current: number; total: number; noText?: boolean };

type FindSession = {
  step: (previous: boolean) => void;
  replace?: (text: string, all: boolean) => void;
  close: () => void;
};

export function DocumentFind({
  groupId,
  root,
  editor,
  pdf,
  canReplace,
  replaceBlocked,
}: {
  groupId: string;
  root?: RefObject<HTMLDivElement | null>;
  editor?: EditorView | null;
  pdf?: RefObject<PdfFind | null>;
  canReplace?: boolean;
  /** 预览等只读视图：替换段照常显示但禁用，快捷键只提示、不切模式。 */
  replaceBlocked?: boolean;
}) {
  const { documentShortcut, documentShortcutKeys } = useContentLoader();
  const { open, focus, show, close: hide, seedRef } = useDocumentFind();
  const [query, setQuery] = useState(() => new SearchQuery({ search: '', literal: true }));
  const [replacement, setReplacement] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [result, setResult] = useState<FindCount | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const session = useRef<FindSession | null>(null);
  const invalid = !!query.search && !query.valid;
  const hasMatches = query.valid && !!result?.total;
  const blocked = canReplace === true && replaceBlocked === true;
  const modeKeys = documentShortcutKeys?.('toggle-document-mode') ?? [];
  const blockedHint = `替换前请先进入编辑模式${modeKeys.length ? `（${modeKeys.join('+')}）` : ''}`;

  const change = (next: Partial<SearchQuery>) => {
    setResult(null);
    setQuery(new SearchQuery({ ...query, ...next, literal: !(next.regexp ?? query.regexp) }));
  };
  const close = () => {
    hide();
    setResult(null);
    if (editor) editor.focus();
    else root?.current?.focus({ preventScroll: true });
  };
  const step = (previous: boolean) => {
    if (hasMatches) session.current?.step(previous);
  };
  const replace = (all: boolean) => {
    if (hasMatches && !blocked) session.current?.replace?.(replacement, all);
  };

  // 入口按钮与快捷键都经工具栏打开查找条：选区在打开前填进查找框，焦点落在目标输入框。
  const seedQuery = useEffectEvent(() => {
    const selected = window.getSelection();
    let text = '';
    if (editor) {
      const { from, to } = editor.state.selection.main;
      text = editor.state.sliceDoc(from, to);
    } else if (
      selected &&
      root?.current?.contains(selected.anchorNode) &&
      root.current.contains(selected.focusNode)
    ) {
      text = selected.toString();
    }
    if (!panel.current?.contains(document.activeElement) && text && !/[\r\n]/.test(text))
      change({ search: text, regexp: false });
  });
  useEffect(() => {
    seedRef.current = seedQuery;
  }, [seedRef]);

  const [debouncedQuery] = useDebounce(query, 150);

  useEffect(() => {
    if (!open || !debouncedQuery.valid) return;
    const current = pdf
      ? pdf.current?.start(debouncedQuery, setResult)
      : root?.current
        ? findInMarkdown(root.current, debouncedQuery, setResult)
        : editor
          ? findInEditor(editor, debouncedQuery, setResult)
          : null;
    session.current = current ?? null;
    return () => {
      current?.close();
      session.current = null;
    };
  }, [open, debouncedQuery, editor, root, pdf]);

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[role="dialog"],[role="alertdialog"],[role="menu"]')) return;
    const inPanel = panel.current?.contains(target);
    if (
      !inPanel &&
      target?.closest('input, textarea, [contenteditable="true"]') &&
      !editor?.dom.contains(target)
    )
      return;
    const action = documentShortcut?.(event, groupId);
    if (action === 'find-in-document' || (action === 'replace-in-document' && canReplace)) {
      event.preventDefault();
      if (event.repeat) return;
      if (action === 'replace-in-document' && blocked) {
        // 已展开时沿用替换框的提示，避免全局通知遮住查找按钮。
        if (open) replaceInput.current?.parentElement?.focus();
        else showToast({ variant: 'neutral', title: blockedHint });
        return;
      }
      const destination = action === 'replace-in-document' ? 'replace' : 'find';
      if (destination === 'replace') setReplaceOpen(true);
      if (open) {
        seedQuery();
        const field = destination === 'replace' ? replaceInput.current : input.current;
        field?.focus();
        field?.select();
      } else show(destination);
      return;
    }
    if (!open || !(inPanel || editor?.dom.contains(target) || root?.current?.contains(target)))
      return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (
      event.key === 'F3' ||
      ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g')
    ) {
      event.preventDefault();
      step(event.shiftKey);
    } else if (
      event.key === 'Enter' &&
      (target === input.current || target === replaceInput.current)
    ) {
      event.preventDefault();
      if (target === replaceInput.current) replace(event.ctrlKey || event.metaKey);
      else step(event.shiftKey);
    }
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  const status = !query.search
    ? ''
    : invalid
      ? '正则有误'
      : !result
        ? '查找中…'
        : result.noText
          ? '无文字层'
          : result.total
            ? `${result.current || '–'} / ${result.total}`
            : '无结果';
  const availableOptions = options.filter(([key]) => key !== 'regexp' || !pdf);
  const replaceBox = (
    <div
      className={cn(
        box,
        fieldBorder,
        'outline-none @2xl:flex-9',
        !replaceOpen && '@max-2xl:hidden',
      )}
      tabIndex={blocked ? -1 : undefined}
    >
      <Input
        ref={replaceInput}
        autoFocus={focus === 'replace'}
        variant="ghost"
        spellCheck={false}
        className="h-7 min-w-0 flex-1 px-2"
        aria-label="替换为"
        placeholder="替换为"
        disabled={blocked}
        value={replacement}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setReplacement(event.target.value)}
      />
      <Tooltip content="替换当前">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="替换当前"
          disabled={blocked || !hasMatches}
          onClick={() => replace(false)}
        >
          <Replace />
        </Button>
      </Tooltip>
      <Tooltip content="全部替换">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="全部替换"
          disabled={blocked || !hasMatches}
          onClick={() => replace(true)}
        >
          <ReplaceAll />
        </Button>
      </Tooltip>
    </div>
  );
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20">
      <div
        className={cn(
          'mx-auto max-w-3xl overflow-hidden p-1 transition-[width,opacity] duration-slow ease-out-strong motion-reduce:transition-none',
          open ? 'w-full' : 'w-8 opacity-0',
          // 查找始终占用工具栏原位，窄栏仅让替换行浮在正文上。
          open &&
            canReplace &&
            replaceOpen &&
            '@max-2xl:rounded-b-control @max-2xl:bg-floating-panel @max-2xl:shadow-card',
        )}
      >
        {open && (
          <div
            ref={panel}
            role="search"
            aria-label="文档内查找"
            data-slot="document-find"
            onMouseDown={(event) => {
              if (event.target instanceof Element && event.target.closest('button'))
                event.preventDefault();
            }}
            className="pointer-events-auto flex min-w-0 flex-col gap-1 @2xl:flex-row @2xl:items-center"
          >
            <div className={cn(box, '@2xl:flex-11', invalid ? 'shadow-invalid' : fieldBorder)}>
              <Input
                ref={input}
                autoFocus={focus === 'find'}
                variant="ghost"
                spellCheck={false}
                className="h-7 min-w-0 flex-1 px-1 aria-invalid:shadow-none @xs:px-2"
                aria-label="查找内容"
                placeholder="查找"
                aria-invalid={invalid}
                value={query.search}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => change({ search: event.target.value })}
              />
              <div className="hidden items-center gap-0.5 @xs:flex">
                {availableOptions.map(([key, label, Icon]) => (
                  <Tooltip content={label} key={key}>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={label}
                      aria-pressed={query[key]}
                      onClick={() => {
                        change({ [key]: !query[key] });
                        input.current?.focus();
                      }}
                    >
                      <Icon />
                    </Button>
                  </Tooltip>
                ))}
                <Tooltip content="上一个匹配" shortcut={['Shift', 'Enter']}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="上一个匹配"
                    disabled={!hasMatches}
                    onClick={() => step(true)}
                  >
                    <ArrowUp />
                  </Button>
                </Tooltip>
                <Tooltip content="下一个匹配" shortcut={['Enter']}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="下一个匹配"
                    disabled={!hasMatches}
                    onClick={() => step(false)}
                  >
                    <ArrowDown />
                  </Button>
                </Tooltip>
              </div>
              <DropdownMenu>
                <Tooltip content="查找选项">
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="@xs:hidden"
                      aria-label="查找选项"
                      aria-pressed={availableOptions.some(([key]) => query[key])}
                    >
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                </Tooltip>
                <DropdownMenuContent
                  align="end"
                  onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    input.current?.focus();
                  }}
                >
                  {availableOptions.map(([key, label]) => (
                    <DropdownMenuCheckboxItem
                      key={key}
                      checked={query[key]}
                      onCheckedChange={(checked) => change({ [key]: checked })}
                    >
                      {label}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!hasMatches} onSelect={() => step(true)}>
                    <ArrowUp />
                    上一个匹配
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!hasMatches} onSelect={() => step(false)}>
                    <ArrowDown />
                    下一个匹配
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <span
                role="status"
                aria-live="polite"
                title={status || undefined}
                className={cn(
                  'max-w-16 truncate px-0.5 text-center text-xs tabular-nums text-ink-3 empty:hidden @xs:max-w-24 @xs:min-w-14 @xs:empty:block',
                  (invalid || (query.search && result?.total === 0)) && 'text-danger',
                )}
              >
                {status}
              </span>
              {canReplace && (
                <Tooltip content={replaceOpen ? '收起替换' : '展开替换'}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="@2xl:hidden"
                    aria-label={replaceOpen ? '收起替换' : '展开替换'}
                    aria-expanded={replaceOpen}
                    onClick={() => setReplaceOpen((value) => !value)}
                  >
                    <ChevronDown
                      className={cn(
                        'transition-transform duration-base',
                        replaceOpen && 'rotate-180',
                      )}
                    />
                  </Button>
                </Tooltip>
              )}
              <Tooltip content="关闭查找" shortcut={['Esc']}>
                <Button size="icon-xs" variant="ghost" aria-label="关闭查找" onClick={close}>
                  <X />
                </Button>
              </Tooltip>
            </div>
            {canReplace && (
              <>
                <ArrowRight
                  aria-hidden
                  className="hidden size-3.5 shrink-0 text-ink-3 @2xl:block"
                />
                {blocked ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{replaceBox}</TooltipTrigger>
                    <TooltipContent side="bottom">{blockedHint}</TooltipContent>
                  </Tooltip>
                ) : (
                  replaceBox
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
