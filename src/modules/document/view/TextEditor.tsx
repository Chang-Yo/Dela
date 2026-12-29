import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completeAnyWord,
  completeFromList,
} from '@codemirror/autocomplete';
import type { Completion, CompletionSource } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import {
  LanguageDescription,
  type LanguageSupport,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  syntaxTree,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import {
  Annotation,
  Compartment,
  EditorState,
  StateEffect,
  Text,
  Transaction,
} from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  lineNumbers,
  placeholder,
  tooltips,
} from '@codemirror/view';
import type { ViewUpdate } from '@codemirror/view';
import { search, searchKeymap } from '@codemirror/search';
import { getStyleTags, tags } from '@lezer/highlight';
import { codeHighlightStyle, markdownHighlightStyle } from './syntax-highlight';
import { useEditorSettings } from './editor-settings';
import { rememberDocumentView, scrollFractionOf, useDocumentViews } from './view-memory';
import { formatByName } from '../../../core/protocol/files';
import { documentSearch } from './editor-find';

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: 'var(--editor-font-size, 0.875rem)',
    backgroundColor: 'transparent',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.625',
    padding: '1.5rem',
  },
  '.cm-content': {
    caretColor: 'var(--syntax-caret)',
    maxWidth: '60rem',
    margin: '0 auto',
  },
  '&.cm-source-file .cm-scroller': { padding: '0 0 1.5rem' },
  '&.cm-source-file .cm-content': {
    maxWidth: 'none',
    margin: '0',
    paddingRight: '1.5rem',
    textAlign: 'left',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--syntax-caret)' },
  '.cm-placeholder': { color: 'var(--ink-3)' },
  // CodeMirror 默认给面板容器加边框，只有隐藏的查找面板时也会挤占编辑区。
  '.cm-panels:has(> .cm-panel[hidden]:only-child)': { display: 'none' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--accent-tint)',
    outline: '1px solid var(--accent)',
  },
  '&.cm-focused .cm-nonmatchingBracket': {
    backgroundColor: 'var(--danger-tint)',
    outline: '1px solid var(--danger)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: 'var(--surface)',
    color: 'var(--ink)',
    border: 'none',
    borderRadius: 'var(--radius-control)',
    boxShadow: 'var(--shadow-overlay)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--font-mono)',
    padding: '0.25rem',
    minWidth: 'min(14rem, 90vw)',
    maxWidth: 'min(28rem, 90vw)',
    maxHeight: '14rem',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: '0.125rem 0.5rem',
    borderRadius: 'var(--radius-chip)',
    lineHeight: '1.625',
  },
  '.cm-tooltip-autocomplete li:hover': { backgroundColor: 'var(--hover)' },
  '.cm-tooltip.cm-tooltip-autocomplete li[aria-selected]': {
    backgroundColor: 'var(--accent-tint)',
    color: 'var(--ink)',
  },
  '.cm-completionMatchedText': {
    color: 'var(--accent-ink)',
    fontWeight: '600',
    textDecoration: 'none',
  },
  // 行号栏横向滚动时 sticky：背景必须不透明并接管左侧留白，否则长行会从行号下透出。
  '.cm-scroller:has(.cm-gutters)': { paddingLeft: '0' },
  '.cm-gutters': {
    border: 'none',
    backgroundColor: 'var(--surface)',
    color: 'var(--ink-3)',
    paddingLeft: '1.5rem',
  },
  '&.cm-source-file .cm-gutters': { paddingLeft: 0, borderRight: '1px solid var(--line)' },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: '3ch',
    padding: '0 0.5rem 0 0.25rem',
  },
  '&.cm-source-file .cm-lineNumbers .cm-gutterElement': {
    minWidth: 'calc(6ch + 0.75rem)',
  },
});

type ResolvedLanguage =
  | { kind: 'markdown' }
  | { kind: 'code'; language: LanguageDescription }
  | { kind: 'text' };

const completeCode: CompletionSource = async (context) => {
  if (context.view?.compositionStarted) return null;
  const { state, pos } = context;
  const sources = state.languageDataAt<CompletionSource | readonly (string | Completion)[]>(
    'autocomplete',
    pos,
  );
  const includeDocumentWords = sources.every((source) => typeof source !== 'function');
  if (includeDocumentWords) {
    const token = getStyleTags(syntaxTree(state).resolveInner(pos, -1));
    if (token?.tags.some((tag) => tag.set.includes(tags.comment) || tag.set.includes(tags.literal)))
      return null;
    if (!sources.length) return completeAnyWord(context);
  }
  const results = await Promise.all(
    sources.map((source) =>
      typeof source === 'function' ? source(context) : completeFromList(source)(context),
    ),
  );
  if (includeDocumentWords) results.push(await completeAnyWord(context));
  const primary = results.find((result) => result?.options.length);
  if (!primary) return null;
  // 一次补全只能替换一段文本，只合并替换范围相同的候选。
  const options = results.flatMap((result) =>
    result?.from === primary.from && result.to === primary.to ? result.options : [],
  );
  return {
    ...primary,
    // 语言包的代码模板也标为关键词，只取文字，避免展开模板和联动填空。
    options: options.map((item) =>
      item.type === 'keyword' && typeof item.apply === 'function'
        ? { label: item.label, type: item.type }
        : item,
    ),
  };
};

const codeEditing = [
  bracketMatching(),
  closeBrackets(),
  indentOnInput(),
  autocompletion({ override: [completeCode], filterStrict: true }),
  tooltips({ tooltipSpace: (view) => view.dom.getBoundingClientRect() }),
  keymap.of([...closeBracketsKeymap, { key: 'Tab', run: acceptCompletion }]),
];

const languageConf = new Compartment();
const codeEditingConf = new Compartment();
const placeholderConf = new Compartment();
const wrappingConf = new Compartment();
const layoutConf = new Compartment();
const contentAttributesConf = new Compartment();
const readOnlyConf = new Compartment();
const lineSeparatorConf = new Compartment();
const externalSync = Annotation.define<boolean>();

function readOnlyExtensions(readOnly: boolean) {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({ tabindex: '0' }),
  ];
}

function replaceDocument(state: EditorState, value: string) {
  const separator = lineSeparatorOf(value);
  // CodeMirror 的位置把一次换行计为一格，即使文件中是 CRLF。
  const current = state.doc.toString();
  const doc = Text.of(value.split(separator));
  const next = doc.toString();
  let from = 0;
  while (from < current.length && from < next.length && current[from] === next[from]) from += 1;
  let currentEnd = current.length;
  let nextEnd = next.length;
  while (currentEnd > from && nextEnd > from && current[currentEnd - 1] === next[nextEnd - 1]) {
    currentEnd -= 1;
    nextEnd -= 1;
  }
  return {
    changes: { from, to: currentEnd, insert: doc.slice(from, nextEnd) },
    effects:
      separator === state.lineBreak
        ? undefined
        : lineSeparatorConf.reconfigure(EditorState.lineSeparator.of(separator)),
    annotations: [externalSync.of(true), Transaction.addToHistory.of(false)],
  };
}

// 换行符跟随文件，避免编辑一处后整篇换行变化。
export function lineSeparatorOf(text: string): '\r\n' | '\n' {
  const first = text.indexOf('\n');
  return first > 0 && text[first - 1] === '\r' ? '\r\n' : '\n';
}

/** 不传文件名（回复撰写框）按 Markdown；按名字找语言，无后缀的 Dockerfile 也能匹配。 */
function languageForFilename(filename: string | undefined): ResolvedLanguage {
  if (!filename) return { kind: 'markdown' };
  if (formatByName(filename) === 'markdown') return { kind: 'markdown' };
  const language = LanguageDescription.matchFilename(languages, filename);
  return language ? { kind: 'code', language } : { kind: 'text' };
}

export function TextEditor({
  value,
  filename,
  onChange,
  onSave,
  onScroll,
  initialScroll,
  placeholderText = '开始记录…',
  lineNumbers: showLineNumbers = true,
  ariaLabel = '笔记编辑器',
  saveOnBlur = true,
  editorStateKey,
  readOnly = false,
  disableHighlighting = false,
  focusOnEdit = false,
  extensions: extraExtensions = [],
  alwaysWrap = false,
  onView,
}: {
  value: string;
  filename?: string;
  onChange: (text: string) => void;
  onSave: () => void;
  onScroll: (top: number, fraction: number) => void;
  /* initialScroll 与 lineNumbers/saveOnBlur 仅取初值：只装配于首次挂载，此后变化不生效。 */
  initialScroll?: (scroller: HTMLElement) => number;
  placeholderText?: string;
  lineNumbers?: boolean;
  ariaLabel?: string;
  /** 失焦即保存是笔记语义；回复编辑器传 false 防止误触发发送。 */
  saveOnBlur?: boolean;
  /** 传入后在切换标签时保留撤销历史和光标。每个编辑器组应使用不同值。 */
  editorStateKey?: string;
  readOnly?: boolean;
  /** 大文件不加载语言支持，关闭高亮与补全以节省分词开销。 */
  disableHighlighting?: boolean;
  focusOnEdit?: boolean;
  extensions?: Extension[];
  alwaysWrap?: boolean;
  onView?: (view: EditorView | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const wordWrap = useEditorSettings((state) => state.wordWrap) || alwaysWrap;
  const latestValue = useRef(value);
  const lastPublishedValue = useRef<string | null>(null);
  const publishChange = useEffectEvent((text: string) => {
    lastPublishedValue.current = text;
    // 组词结束的定时回调可能早于 React 提交新的 value。
    latestValue.current = text;
    onChange(text);
  });
  const save = useEffectEvent(onSave);
  const reportScroll = useEffectEvent(onScroll);
  /* 外部值同步：IME 组文期间全量替换文档会打断输入法，推迟到组文结束后再补。 */
  const syncValue = () => {
    const current = view.current;
    if (!current) return;
    if (latestValue.current === lastPublishedValue.current) return;
    const text = current.state.sliceDoc();
    if (latestValue.current === text) return;
    if (current.compositionStarted) {
      return;
    }
    lastPublishedValue.current = null;
    current.dispatch(replaceDocument(current.state, latestValue.current));
  };
  const installLanguage = useEffectEvent(
    (current: EditorView, name: string | undefined, support: LanguageSupport) => {
      if (view.current !== current || filename !== name || disableHighlighting) return;
      current.dispatch({
        effects: languageConf.reconfigure([
          support,
          codeEditingConf.of(current.state.readOnly ? [] : codeEditing),
        ]),
      });
    },
  );
  useEffect(() => {
    const previous = editorStateKey
      ? useDocumentViews.getState().views[editorStateKey]?.editor
      : undefined;
    const extensions: Extension[] = [
      lineSeparatorConf.of(EditorState.lineSeparator.of(lineSeparatorOf(value))),
      history(),
      languageConf.of([]),
      syntaxHighlighting(markdownHighlightStyle),
      readOnlyConf.of(readOnlyExtensions(readOnly)),
      ...extraExtensions,
      ...(showLineNumbers ? [lineNumbers()] : []),
      wrappingConf.of(wordWrap ? EditorView.lineWrapping : []),
      layoutConf.of(
        EditorView.editorAttributes.of({
          class: filename ? 'cm-source-file' : '',
        }),
      ),
      placeholderConf.of(placeholder(placeholderText)),
      onView ? documentSearch.of([]) : search({ top: true }),
      keymap.of([
        ...markdownKeymap,
        {
          key: 'Mod-s',
          run: () => {
            flushChange();
            save();
            return true;
          },
        },
        {
          key: 'Mod-Enter',
          run: () => {
            flushChange();
            save();
            return true;
          },
        },
        ...searchKeymap.filter((binding) => !onView || !binding.scope),
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      editorTheme,
      syntaxHighlighting(codeHighlightStyle),
      contentAttributesConf.of(
        EditorView.contentAttributes.of({
          spellcheck: 'false',
          'aria-label': ariaLabel,
        }),
      ),
      EditorView.updateListener.of((update) => {
        session.state = update.state;
        if (update.selectionSet) {
          const position = update.state.doc.lineAt(update.state.selection.main.head);
          setCursor({
            line: position.number,
            column: update.state.selection.main.head - position.from + 1,
          });
        }
        if (
          update.docChanged &&
          !update.transactions.some((transaction) => transaction.annotation(externalSync))
        ) {
          // 大文件延迟拍平全文字符串，避免每次按键产生几十 MB 临时拷贝。
          if (update.state.doc.length > 65_536) {
            if (changeTimer) clearTimeout(changeTimer);
            changeTimer = window.setTimeout(flushChange, 150);
          } else {
            if (changeTimer) {
              clearTimeout(changeTimer);
              changeTimer = null;
            }
            publishChange(update.state.sliceDoc());
          }
        }
      }),
      EditorView.domEventHandlers({
        blur: () => {
          flushChange();
          if (saveOnBlur) save();
          return false;
        },
        compositionend: () => {
          window.setTimeout(syncValue, 0);
          return false;
        },
      }),
    ];
    let changeTimer: number | null = null;
    const flushChange = () => {
      if (changeTimer === null) return;
      clearTimeout(changeTimer);
      changeTimer = null;
      if (view.current) publishChange(view.current.state.sliceDoc());
    };
    // 复用光标和撤销历史，但让保存和图片插入使用本次打开的文件路径。
    let state = previous
      ? previous.state.update({
          effects: [languageConf.reconfigure([]), StateEffect.reconfigure.of(extensions)],
        }).state
      : EditorState.create({ doc: value, extensions });
    if (previous && state.sliceDoc() !== value)
      state = state.update(replaceDocument(state, value)).state;
    const session = { state };
    if (editorStateKey) rememberDocumentView(editorStateKey, { editor: session });
    const current = new EditorView({ parent: host.current!, state });
    current.scrollDOM.scrollTop = initialScroll?.(current.scrollDOM) ?? 0;
    const updateCursor = () => {
      const position = current.state.doc.lineAt(current.state.selection.main.head);
      setCursor({
        line: position.number,
        column: current.state.selection.main.head - position.from + 1,
      });
    };
    const handleScroll = () => {
      reportScroll(current.scrollDOM.scrollTop, scrollFractionOf(current.scrollDOM));
    };
    current.scrollDOM.addEventListener('scroll', handleScroll);
    view.current = current;
    onView?.(current);
    updateCursor();
    return () => {
      flushChange();
      onView?.(null);
      closeCompletion(current);
      if (onView) current.dispatch({ effects: documentSearch.reconfigure([]) });
      session.state = current.state;
      current.scrollDOM.removeEventListener('scroll', handleScroll);
      current.destroy();
      view.current = null;
    };
  }, [editorStateKey, onView]);
  useEffect(() => {
    view.current?.dispatch({
      effects: wrappingConf.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);
  useEffect(() => {
    const current = view.current;
    if (!current) return;
    // 卸载补全扩展前先取消等待中的查询，避免它继续读取已移除的状态。
    if (readOnly) closeCompletion(current);
    current.dispatch({
      effects: [
        readOnlyConf.reconfigure(readOnlyExtensions(readOnly)),
        codeEditingConf.reconfigure(readOnly ? [] : codeEditing),
      ],
    });
    if (focusOnEdit && !readOnly) current.focus();
  }, [readOnly, focusOnEdit]);
  useEffect(() => {
    view.current?.dispatch({
      effects: contentAttributesConf.reconfigure(
        EditorView.contentAttributes.of({
          spellcheck: 'false',
          'aria-label': ariaLabel,
        }),
      ),
    });
  }, [ariaLabel]);
  useEffect(() => {
    view.current?.dispatch({
      effects: layoutConf.reconfigure(
        EditorView.editorAttributes.of({
          class: filename ? 'cm-source-file' : '',
        }),
      ),
    });
  }, [filename]);
  useEffect(() => {
    latestValue.current = value;
    syncValue();
  }, [value]);
  useEffect(() => {
    const current = view.current;
    if (!current || disableHighlighting) return;
    const resolved = languageForFilename(filename);
    if (resolved.kind === 'text') return;
    if (resolved.kind === 'markdown') {
      current.dispatch({
        effects: languageConf.reconfigure(
          markdown({ base: markdownLanguage, codeLanguages: languages }),
        ),
      });
    } else {
      void resolved.language.load().then((support) => installLanguage(current, filename, support));
    }
    // 文件在外部变大时，先卸载旧解析器，再同步新正文。
    return () => {
      if (view.current !== current) return;
      closeCompletion(current);
      current.dispatch({ effects: languageConf.reconfigure([]) });
    };
  }, [editorStateKey, onView, filename, disableHighlighting]);
  useEffect(() => {
    view.current?.dispatch({
      effects: placeholderConf.reconfigure(placeholder(placeholderText)),
    });
  }, [placeholderText]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div ref={host} className="min-h-0 w-full flex-1 overflow-hidden" />
      {editorStateKey !== undefined && (
        <div className="flex h-6 shrink-0 items-center justify-end border-t px-3 text-xs text-ink-3">
          行 {cursor.line}，列 {cursor.column}
        </div>
      )}
    </div>
  );
}

class ImageUploadWidget extends WidgetType {
  toDOM() {
    const element = document.createElement('span');
    element.className = 'text-ink-3';
    element.textContent = '正在插入图片…';
    element.setAttribute('role', 'status');
    return element;
  }
}

export function markdownImageInsert(
  save: (file: File) => Promise<string>,
  onError: (error: unknown) => void,
): Extension {
  const uploads = ViewPlugin.define(
    () => ({
      active: true,
      positions: new Map<symbol, number>(),
      decorations: Decoration.none,
      destroy() {
        this.active = false;
      },
      update(update: ViewUpdate) {
        for (const [id, pos] of this.positions)
          this.positions.set(id, update.changes.mapPos(pos, 1));
        this.decorations = Decoration.set(
          [...this.positions.values()].map((pos) =>
            Decoration.widget({
              widget: new ImageUploadWidget(),
              side: 1,
            }).range(pos),
          ),
          true,
        );
      },
    }),
    { decorations: (plugin) => plugin.decorations },
  );
  const insert = (view: EditorView, files: File[], at: number) => {
    if (view.state.readOnly) return false;
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (!images.length) return false;
    const id = Symbol();
    const pending = view.plugin(uploads)!;
    pending.positions.set(id, at);
    view.dispatch({});
    void (async () => {
      for (const file of images) {
        try {
          const ref = await save(file);
          if (!pending.active) return;
          const pos = pending.positions.get(id)!;
          const target = encodeURI(ref).replace(/\(/g, '%28').replace(/\)/g, '%29');
          const text = `![${file.name.replace(/[[\]\n]/g, ' ')}](${target})`;
          view.dispatch({
            changes: { from: pos, insert: text },
            selection: { anchor: pos + text.length },
          });
        } catch (error) {
          onError(error);
        }
      }
      if (pending.active) {
        pending.positions.delete(id);
        view.dispatch({});
      }
    })();
    return true;
  };
  return [
    uploads,
    EditorView.domEventHandlers({
      paste: (event, view) => {
        if (!insert(view, [...(event.clipboardData?.files ?? [])], view.state.selection.main.head))
          return false;
        event.preventDefault();
        return true;
      },
      drop: (event, view) => {
        const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (
          !insert(
            view,
            [...(event.dataTransfer?.files ?? [])],
            at ?? view.state.selection.main.head,
          )
        )
          return false;
        event.preventDefault();
        return true;
      },
    }),
  ];
}
