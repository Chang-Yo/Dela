import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { SearchQuery } from '@codemirror/search';
import type { EditorView } from '@codemirror/view';
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  Regex,
  Replace,
  ReplaceAll,
  Search,
  WholeWord,
  X,
} from 'lucide-react';
import { Button } from '../../../ui/button';
import { Input } from '../../../ui/input';
import { cn } from '../../../ui/lib/cn';
import { useContentLoader } from './loader';
import { findInEditor } from './editor-find';
import { findInMarkdown } from './markdown-find';
import type { PdfFind } from './PdfReader';

const options = [
  ['caseSensitive', '区分大小写', CaseSensitive],
  ['wholeWord', '全字匹配', WholeWord],
  ['regexp', '使用正则表达式', Regex],
] as const;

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
  onEdit,
}: {
  groupId: string;
  root?: RefObject<HTMLDivElement | null>;
  editor?: EditorView | null;
  pdf?: RefObject<PdfFind | null>;
  canReplace?: boolean;
  onEdit?: () => void;
}) {
  const { documentShortcut } = useContentLoader();
  const [mode, setMode] = useState<'find' | 'replace' | null>(null);
  const [query, setQuery] = useState(() => new SearchQuery({ search: '', literal: true }));
  const [replacement, setReplacement] = useState('');
  const [result, setResult] = useState<FindCount | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const session = useRef<FindSession | null>(null);
  const open = mode !== null;
  const replacing = canReplace && mode === 'replace' && !onEdit;
  const invalid = !!query.search && !query.valid;
  const hasMatches = query.valid && !!result?.total;

  useEffect(() => {
    if (!open || !query.valid) return;
    const current = pdf
      ? pdf.current?.start(query, setResult)
      : root?.current
        ? findInMarkdown(root.current, query, setResult)
        : editor
          ? findInEditor(editor, query, setResult)
          : null;
    session.current = current ?? null;
    return () => {
      current?.close();
      session.current = null;
    };
  }, [open, query, editor, root, pdf]);

  const change = (next: Partial<SearchQuery>) => {
    setResult(null);
    setQuery(new SearchQuery({ ...query, ...next, literal: !(next.regexp ?? query.regexp) }));
  };
  const show = (replace: boolean) => {
    const selected = window.getSelection();
    let seed = '';
    if (editor) {
      const { from, to } = editor.state.selection.main;
      seed = editor.state.sliceDoc(from, to);
    } else if (
      selected &&
      root?.current?.contains(selected.anchorNode) &&
      root.current.contains(selected.focusNode)
    ) {
      seed = selected.toString();
    }
    if (!panel.current?.contains(document.activeElement) && seed && !/[\r\n]/.test(seed)) {
      change({ search: seed, regexp: false });
    }
    if (replace && canReplace) onEdit?.();
    setMode(replace ? 'replace' : 'find');
    input.current?.focus();
    input.current?.select();
  };
  const close = () => {
    setMode(null);
    setResult(null);
    if (editor) editor.focus();
    else root?.current?.focus({ preventScroll: true });
  };
  const step = (previous: boolean) => {
    if (hasMatches) session.current?.step(previous);
  };
  const replace = (all: boolean) => {
    if (hasMatches && replacing) session.current?.replace?.(replacement, all);
  };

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
      if (!event.repeat) show(action === 'replace-in-document');
      return;
    }
    if (!open || !(inPanel || editor?.dom.contains(target) || root?.current?.contains(target)))
      return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (
      event.key === 'Tab' &&
      replacing &&
      ((!event.shiftKey && target === input.current) ||
        (event.shiftKey && target === replaceInput.current))
    ) {
      event.preventDefault();
      const field = event.shiftKey ? input : replaceInput;
      field.current?.focus();
      field.current?.select();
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
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="查找"
        title={canReplace ? '查找和替换' : '查找'}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (open ? close() : show(false))}
      >
        <Search />
      </Button>
      {open && (
        <div
          ref={panel}
          role="search"
          aria-label="文档内查找"
          data-slot="document-find"
          data-replace={!!replacing}
          onMouseDown={(event) => {
            if (event.target instanceof Element && event.target.closest('button'))
              event.preventDefault();
          }}
          className="absolute inset-x-4 top-full ml-auto flex max-w-md items-start gap-1 rounded-card border bg-surface p-1.5 shadow-overlay @max-[360px]:inset-x-2"
        >
          {canReplace && (
            <Button
              size="icon-2xs"
              className="mt-1"
              variant="ghost"
              aria-label="切换替换"
              aria-expanded={!!replacing}
              title={replacing ? '收起替换' : onEdit ? '切换到源码并替换' : '展开替换'}
              onClick={() => {
                if (!replacing) onEdit?.();
                setMode(replacing ? 'find' : 'replace');
                input.current?.focus();
              }}
            >
              {replacing ? <ChevronDown /> : <ChevronRight />}
            </Button>
          )}
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 gap-y-1.5 @max-[25rem]:grid-cols-1 @max-[25rem]:gap-y-1">
            <div
              className={cn(
                'flex min-w-0 items-center gap-0.5 rounded-control bg-field pr-1 shadow-hairline focus-within:shadow-focus',
                invalid && 'shadow-invalid',
              )}
            >
              <Input
                ref={input}
                variant="ghost"
                autoFocus
                spellCheck={false}
                className="h-7 flex-1 px-2"
                aria-label="查找内容"
                placeholder="查找"
                aria-invalid={invalid}
                value={query.search}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => change({ search: event.target.value })}
              />
              {options.map(
                ([key, label, Icon]) =>
                  (key !== 'regexp' || !pdf) && (
                    <Button
                      key={key}
                      size="icon-2xs"
                      variant="ghost"
                      aria-label={label}
                      title={label}
                      aria-pressed={query[key]}
                      onClick={() => {
                        change({ [key]: !query[key] });
                        input.current?.focus();
                      }}
                    >
                      <Icon />
                    </Button>
                  ),
              )}
            </div>
            <div className="flex items-center gap-1">
              <span
                role="status"
                aria-live="polite"
                className={cn(
                  'min-w-14 px-1 text-center text-xs whitespace-nowrap tabular-nums text-ink-3 @max-[25rem]:mr-auto',
                  (invalid || (query.search && result?.total === 0)) && 'text-danger',
                )}
              >
                {status}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="上一个匹配"
                title="上一个匹配 (Shift+Enter)"
                disabled={!hasMatches}
                onClick={() => step(true)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="下一个匹配"
                title="下一个匹配 (Enter)"
                disabled={!hasMatches}
                onClick={() => step(false)}
              >
                <ArrowDown />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="关闭查找"
                title="关闭查找 (Esc)"
                onClick={close}
              >
                <X />
              </Button>
            </div>
            {replacing && (
              <div className="contents @max-[25rem]:flex @max-[25rem]:items-center @max-[25rem]:gap-1">
                <Input
                  ref={replaceInput}
                  spellCheck={false}
                  className="h-7 min-w-0 flex-1 px-2"
                  aria-label="替换为"
                  placeholder="替换为"
                  value={replacement}
                  onChange={(event) => setReplacement(event.target.value)}
                />
                <div className="flex items-center gap-1">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="替换当前"
                    title="替换当前"
                    disabled={!hasMatches}
                    onClick={() => replace(false)}
                  >
                    <Replace />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="全部替换"
                    title="全部替换"
                    disabled={!hasMatches}
                    onClick={() => replace(true)}
                  >
                    <ReplaceAll />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
