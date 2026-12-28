import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import {
  defaultKeymap,
  history,
  historyKeymap,
  insertNewlineAndIndent,
  isolateHistory,
} from '@codemirror/commands';
import { insertNewlineContinueMarkup, markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { fileIconUrl } from '../../workspace/view';
import { cn } from '../../../ui/lib/cn';
import { codeHighlightStyle, markdownHighlightStyle } from '../../document/view';
import type { ChatReference } from './drafts';
import { matchReferenceTokens, referenceLabel } from './reference-tokens';

/** 容器注入的菜单键盘协议：返回 True 表示已消费该按键。 */
export type ComposerMenuKey = 'down' | 'up' | 'select' | 'close' | 'previous' | 'next';
type ComposerMenuApi = { onKey: (key: ComposerMenuKey) => boolean };

export type ComposerEditorHandle = {
  focus: (position?: 'end') => void;
  insertAt: (pos: number, text: string) => void;
  replaceRange: (from: number, to: number, text: string) => void;
  selectionStart: () => number;
};

// 文档保留完整引用，界面只显示图标和名称。
// atomicRanges 让光标和退格一次跨过整段引用，包括引号。
const setReferenceOptions = StateEffect.define<ChatReference[]>();
const referenceField = StateField.define<ChatReference[]>({
  create: () => [],
  update: (value, tr) => {
    for (const effect of tr.effects) if (effect.is(setReferenceOptions)) return effect.value;
    return value;
  },
});

// CodeMirror 的引用控件直接建 DOM，路径均为静态图标。
const iconPaths = {
  file: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4 M10 9H8 M16 13H8 M16 17H8',
  session: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  skill:
    'M11 3L13.5 10.5L21 13L13.5 15.5L11 23L8.5 15.5L1 13L8.5 10.5Z M20 2v5 M17.5 4.5h5 M4 3v3 M2.5 4.5h3',
  mcp: 'M9 2v6 M15 2v6 M6 8h12v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4Z M12 17v5',
};

class ReferenceWidget extends WidgetType {
  constructor(readonly ref: ChatReference) {
    super();
  }
  eq(other: ReferenceWidget) {
    return other.ref.title === this.ref.title && other.ref.kind === this.ref.kind;
  }
  toDOM() {
    const { title, kind = 'file' } = this.ref;
    const label = document.createElement('span');
    label.className = 'font-semibold text-accent-ink';
    label.title = kind === 'skill' || kind === 'mcp' ? this.ref.key : title;
    const span = document.createElement('span');
    span.className = 'dela-ref-icon';
    span.setAttribute('aria-hidden', 'true');
    const url = kind === 'file' ? fileIconUrl(title) : null;
    if (url) {
      const image = document.createElement('img');
      image.src = url;
      image.alt = '';
      image.draggable = false;
      span.append(image);
    } else
      span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${iconPaths[kind]}"/></svg>`;
    label.append(span, referenceLabel(this.ref));
    return label;
  }
}

function referenceDecorations(view: EditorView): DecorationSet {
  const options = view.state.field(referenceField, false) ?? [];
  const builder = new RangeSetBuilder<Decoration>();
  for (const { start, end, ref } of matchReferenceTokens(view.state.doc.toString(), options)) {
    builder.add(start, end, Decoration.replace({ widget: new ReferenceWidget(ref) }));
  }
  return builder.finish();
}

const referencePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = referenceDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.transactions.some((tr) =>
          tr.effects.some((effect) => effect.is(setReferenceOptions)),
        )
      )
        this.decorations = referenceDecorations(update.view);
    }
  },
  { decorations: (value) => value.decorations },
);

// 编辑区内边距：.cm-scroller 与占位符覆盖层共用，避免两处漂移。rem 随主题字号缩放。
const SCROLLER_PADDING = { x: '1rem', top: '0.875rem' };

const composerTheme = EditorView.theme({
  '&': { fontSize: '0.875rem', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.65',
    overflowY: 'auto',
    maxHeight: 'min(14rem, 38vh)',
    padding: `${SCROLLER_PADDING.top} ${SCROLLER_PADDING.x} 0.375rem`,
  },
  // CM 默认的内边距会让光标/正文相对自绘占位符偏移，统一归零，共用同一原点。
  '.cm-content': { caretColor: 'inherit', padding: '0' },
  '.cm-line': { padding: '0' },
  '.dela-ref-icon': {
    display: 'inline-flex',
    alignItems: 'center',
    marginRight: '0.125rem',
    color: 'var(--ink-2)',
    verticalAlign: '-0.125em',
  },
  '.dela-ref-icon svg, .dela-ref-icon img': { width: '1em', height: '1em' },
});

const heroTheme = EditorView.theme({
  '.cm-content': { minHeight: '4rem' },
});

function filesFromTransfer(transfer: DataTransfer | null): File[] {
  if (!transfer) return [];
  const files: File[] = [];
  for (const item of transfer.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}

export function ComposerEditor({
  value,
  onChange,
  onSend,
  onCaret,
  onFiles,
  menu,
  menuAria,
  placeholderText,
  hero = false,
  handleRef,
  className,
  referenceOptions,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onCaret: (text: string, caret: number) => void;
  onFiles: (files: File[]) => void;
  menu: ComposerMenuApi;
  menuAria?: { open: boolean; listId: string; activeId: string | null };
  placeholderText: string;
  hero?: boolean;
  handleRef: RefObject<ComposerEditorHandle | null>;
  className?: string;
  referenceOptions: ChatReference[];
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const emitChange = useEffectEvent(onChange);
  const emitSend = useEffectEvent(onSend);
  const emitCaret = useEffectEvent(onCaret);
  const emitFiles = useEffectEvent(onFiles);
  const pressMenuKey = useEffectEvent((key: ComposerMenuKey) => menu.onKey(key));

  useEffect(() => {
    const current = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          EditorView.lineWrapping,
          referenceField,
          referencePlugin,
          EditorView.atomicRanges.of(
            (target) => target.plugin(referencePlugin)?.decorations ?? Decoration.none,
          ),
          Prec.highest(
            keymap.of([
              // 候选菜单打开时接管方向键/Enter/Tab/Esc；返回 false 回落到默认行为。
              { key: 'ArrowDown', run: () => pressMenuKey('down') },
              { key: 'ArrowUp', run: () => pressMenuKey('up') },
              { key: 'ArrowLeft', run: () => pressMenuKey('previous') },
              { key: 'ArrowRight', run: () => pressMenuKey('next') },
              { key: 'Escape', run: () => pressMenuKey('close') },
              { key: 'Tab', run: () => pressMenuKey('select') },
              {
                key: 'Enter',
                run: (target) => {
                  // IME 组文中的 Enter 是候选词操作，不发送。
                  if (target.compositionStarted) return false;
                  if (pressMenuKey('select')) return true;
                  emitSend();
                  return true;
                },
              },
              { key: 'Shift-Enter', run: insertNewlineContinueMarkup },
              { key: 'Shift-Enter', run: insertNewlineAndIndent },
            ]),
          ),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          composerTheme,
          hero ? heroTheme : [],
          syntaxHighlighting(codeHighlightStyle),
          syntaxHighlighting(markdownHighlightStyle),
          EditorView.contentAttributes.of({ 'aria-label': '发送给助手', spellcheck: 'false' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) emitChange(update.state.doc.toString());
            if (update.docChanged || update.selectionSet)
              emitCaret(update.state.doc.toString(), update.state.selection.main.head);
          }),
          EditorView.domEventHandlers({
            blur: () => {
              pressMenuKey('close');
            },
            paste: (event) => {
              const files = filesFromTransfer(event.clipboardData);
              if (!files.length) return false;
              event.preventDefault();
              emitFiles(files);
              return true;
            },
          }),
        ],
      }),
    });
    view.current = current;
    handleRef.current = {
      focus: (position) => {
        if (position === 'end')
          current.dispatch({
            selection: { anchor: current.state.doc.length },
            scrollIntoView: true,
          });
        current.focus();
      },
      insertAt: (pos, text) =>
        current.dispatch({
          annotations: isolateHistory.of('full'),
          changes: { from: pos, to: pos, insert: text },
          selection: { anchor: pos + text.length },
          scrollIntoView: true,
        }),
      replaceRange: (from, to, text) =>
        current.dispatch({
          annotations: isolateHistory.of('full'),
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true,
        }),
      selectionStart: () => current.state.selection.main.head,
    };
    return () => {
      handleRef.current = null;
      view.current = null;
      current.destroy();
    };
  }, []);
  // 外部值同步（发送失败恢复等）：IME 组文期间全量替换会打断输入法，此时丢弃外部变更，
  // 以用户输入为准（后续 onChange 会把草稿收敛回编辑器内容）。
  useEffect(() => {
    const current = view.current;
    if (!current || value === current.state.doc.toString() || current.compositionStarted) return;
    current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } });
  }, [value]);
  useEffect(() => {
    view.current?.dispatch({ effects: setReferenceOptions.of(referenceOptions) });
  }, [referenceOptions]);
  // combobox 语义落在 CM 内容元素：属性 CM 不管理，命令式同步；
  // 拆成原始值做依赖，打字时不重复写 DOM。
  const menuAriaOpen = menuAria?.open ?? false;
  const menuAriaListId = menuAria?.listId ?? '';
  const menuAriaActiveId = menuAria?.activeId ?? null;
  useEffect(() => {
    const content = view.current?.contentDOM;
    if (!content) return;
    content.setAttribute('role', 'combobox');
    content.setAttribute('aria-expanded', String(menuAriaOpen));
    content.setAttribute('aria-controls', menuAriaListId);
    if (menuAriaOpen && menuAriaActiveId)
      content.setAttribute('aria-activedescendant', menuAriaActiveId);
    else content.removeAttribute('aria-activedescendant');
  }, [menuAriaActiveId, menuAriaListId, menuAriaOpen]);
  // 占位符用自绘覆盖层：CM 内置 placeholder 的行内 widget 会让空文档的光标视觉上落在文字右侧，
  // 与实际插入点不一致。
  const empty = value.length === 0;
  return (
    <div className={cn('relative', className)} ref={host}>
      {empty && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute select-none break-words text-ink-3"
          style={{
            fontSize: '0.875rem',
            left: SCROLLER_PADDING.x,
            lineHeight: '1.65',
            right: SCROLLER_PADDING.x,
            top: SCROLLER_PADDING.top,
          }}
        >
          {placeholderText}
        </div>
      )}
    </div>
  );
}
