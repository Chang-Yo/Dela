import { Compartment, EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { FindCount } from './DocumentFind';
import {
  closeSearchPanel,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  setSearchQuery,
  SearchQuery,
} from '@codemirror/search';

export const documentSearch = new Compartment();

const MAX_FIND_MATCHES = 10_000;
const DOC_CHANGE_DEBOUNCE_MS = 180;

export function findInEditor(
  view: EditorView,
  query: SearchQuery,
  report: (count: FindCount) => void,
) {
  let matches: { from: number; to: number }[] = [];
  let reindexTimer: ReturnType<typeof setTimeout> | null = null;
  const collect = () => {
    matches = [];
    const cursor = query.getCursor(view.state);
    for (let result = cursor.next(); !result.done; result = cursor.next()) {
      matches.push(result.value);
      if (matches.length >= MAX_FIND_MATCHES) break;
    }
  };
  const count = () => {
    const { from, to } = view.state.selection.main;
    report({
      current: matches.findIndex((match) => match.from === from && match.to === to) + 1,
      total: matches.length,
    });
  };
  const select = (index: number) => {
    const match = matches[index];
    if (!match) return;
    const selection = EditorSelection.single(match.from, match.to);
    view.dispatch({
      selection,
      effects: EditorView.scrollIntoView(selection.main, { y: 'center' }),
      userEvent: 'select.search',
    });
  };

  // 查找框在工具栏中，CodeMirror 仍负责可见区域高亮、替换与撤销。
  const extension = search({
    literal: true,
    scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' }),
    createPanel: () => {
      const dom = document.createElement('div');
      dom.hidden = true;
      return {
        dom,
        update(update) {
          if (update.docChanged) {
            if (reindexTimer) clearTimeout(reindexTimer);
            reindexTimer = setTimeout(() => {
              reindexTimer = null;
              collect();
              count();
            }, DOC_CHANGE_DEBOUNCE_MS);
            return;
          }
          if (update.selectionSet) count();
        },
      };
    },
  });
  view.dispatch({ effects: documentSearch.reconfigure(extension) });
  openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(query) });
  collect();
  const start = matches.findIndex((m) => m.from >= view.state.selection.main.from);
  select(Math.max(start, 0));
  count();
  return {
    step(previous: boolean) {
      if (reindexTimer) {
        clearTimeout(reindexTimer);
        reindexTimer = null;
        collect();
      }
      const { from, to } = view.state.selection.main;
      const index = previous
        ? matches.findLastIndex((m) => m.from < from)
        : matches.findIndex((m) => m.from >= to && (m.from !== from || m.to !== to));
      select(index < 0 ? (previous ? matches.length - 1 : 0) : index);
    },
    replace(text: string, all: boolean) {
      if (reindexTimer) {
        clearTimeout(reindexTimer);
        reindexTimer = null;
        collect();
      }
      if (view.state.readOnly || !matches.length) return;
      view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ ...query, replace: text })) });
      if (all) replaceAll(view);
      else replaceNext(view);
      if (reindexTimer) {
        clearTimeout(reindexTimer);
        reindexTimer = null;
      }
      collect();
      count();
    },
    close() {
      if (reindexTimer) {
        clearTimeout(reindexTimer);
        reindexTimer = null;
      }
      if (!view.dom.isConnected) return;
      closeSearchPanel(view);
      view.dispatch({ effects: documentSearch.reconfigure([]) });
    },
  };
}
