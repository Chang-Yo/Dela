import { syntaxTree } from '@codemirror/language';
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

const inlineCode = Decoration.mark({ class: 'cm-md-code-font' });
const codeLine = Decoration.line({ class: 'cm-md-codeblock-font' });

type Range = { from: number; to: number; value: Decoration };

function codeRanges(view: EditorView): DecorationSet {
  const { state } = view;
  const ranges: Range[] = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
          const last = state.doc.lineAt(node.to).number;
          for (let n = state.doc.lineAt(node.from).number; n <= last; n += 1) {
            const at = state.doc.line(n).from;
            ranges.push({ from: at, to: at, value: codeLine });
          }
          return false;
        }
        if (node.name === 'InlineCode' && node.to > node.from) {
          const sameLine = state.doc.lineAt(node.from).number === state.doc.lineAt(node.to).number;
          if (sameLine) ranges.push({ from: node.from, to: node.to, value: inlineCode });
        }
      },
    });
  }
  ranges.sort((a, b) => a.from - b.from || a.value.startSide - b.value.startSide);
  const builder = new RangeSetBuilder<Decoration>();
  for (const range of ranges) builder.add(range.from, range.to, range.value);
  return builder.finish();
}

export function markdownCodeFont(): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = codeRanges(view);
        }
        update(update: ViewUpdate) {
          if (
            update.docChanged ||
            update.viewportChanged ||
            syntaxTree(update.startState) !== syntaxTree(update.state)
          )
            this.decorations = codeRanges(update.view);
        }
      },
      { decorations: (plugin) => plugin.decorations },
    ),
    EditorView.theme({
      '.cm-md-code-font, .cm-md-codeblock-font': { fontFamily: 'var(--font-mono)' },
    }),
  ];
}
