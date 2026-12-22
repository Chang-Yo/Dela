import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import {
  defaultKeymap,
  history,
  historyKeymap,
  insertNewlineAndIndent,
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
import { cn } from '@dela-internal/components/lib/cn';
import { codeHighlightStyle, markdownHighlightStyle } from '@dela-agent/markdown/syntax-highlight';
import type { ChatReference } from './drafts';
import { matchReferenceTokens, referenceLabel } from './reference-tokens';

/** 容器注入的菜单键盘协议：返回 True 表示已消费该按键。 */
type ComposerMenuApi = {
  onKey: (key: 'down' | 'up' | 'select' | 'close') => boolean;
};

export type ComposerEditorHandle = {
  focus: () => void;
  insertAt: (pos: number, text: string) => void;
  replaceRange: (from: number, to: number, text: string) => void;
  selectionStart: () => number;
};

// 文档保留完整路径或会话标题，界面只显示图标和名称。
// atomicRanges 让光标和退格一次跨过整段引用，包括引号。
const setReferenceOptions = StateEffect.define<ChatReference[]>();
const referenceField = StateField.define<ChatReference[]>({
  create: () => [],
  update: (value, tr) => {
    for (const effect of tr.effects) if (effect.is(setReferenceOptions)) return effect.value;
    return value;
  },
});

// 文件图标（lucide file-text 同形）：widget 里直接建 DOM，不经 React。
const FILE_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>';

const SESSION_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

class ReferenceWidget extends WidgetType {
  constructor(readonly ref: ChatReference) {
    super();
  }
  eq(other: ReferenceWidget) {
    return other.ref.title === this.ref.title && other.ref.session === this.ref.session;
  }
  toDOM() {
    const { title, session } = this.ref;
    const label = document.createElement('span');
    label.className = 'font-semibold text-accent-ink';
    label.title = title;
    const span = document.createElement('span');
    span.className = 'dela-ref-icon';
    span.setAttribute('aria-hidden', 'true');
    const url = session ? null : fileIconUrl(title);
    if (url) {
      const image = document.createElement('img');
      image.src = url;
      image.alt = '';
      image.draggable = false;
      span.append(image);
    } else span.innerHTML = session ? SESSION_ICON_SVG : FILE_ICON_SVG;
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
  const pressMenuKey = useEffectEvent((key: 'down' | 'up' | 'select' | 'close') => menu.onKey(key));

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
      focus: () => current.focus(),
      insertAt: (pos, text) =>
        current.dispatch({
          changes: { from: pos, to: pos, insert: text },
          selection: { anchor: pos + text.length },
          scrollIntoView: true,
        }),
      replaceRange: (from, to, text) =>
        current.dispatch({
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
