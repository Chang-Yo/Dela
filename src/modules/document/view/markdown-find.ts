import type { SearchQuery } from '@codemirror/search';
import { Text as EditorText } from '@codemirror/state';
import type { FindCount } from './DocumentFind';

const MAX_FIND_MATCHES = 5_000;
const MUTATION_DEBOUNCE_MS = 150;
const IGNORED_SELECTOR =
  '[hidden], .katex-mathml, script, style, button:not([data-streamdown="link"]), [data-streamdown="code-block-header"]';
const BLOCK_SELECTOR = 'p,h1,h2,h3,h4,h5,h6,li,th,td,dt,dd,pre,div,summary,blockquote,figcaption';

// 同一段落的换色、加粗和链接可以拆成多个文本节点，查找时仍是一句话。
export function markdownRanges(root: HTMLElement, query: SearchQuery) {
  const ranges: Range[] = [];
  const nodes: { node: Text; offset: number }[] = [];
  let text = '';
  let block: Element | null = null;
  const flush = () => {
    if (!text || ranges.length >= MAX_FIND_MATCHES) {
      nodes.length = 0;
      text = '';
      return;
    }
    const cursor = query.getCursor(EditorText.of(text.split('\n')));
    let index = 0;
    for (let result = cursor.next(); !result.done; result = cursor.next()) {
      const { from, to } = result.value;
      if (from === to) continue;
      while (nodes[index + 1] && nodes[index + 1]!.offset <= from) index++;
      const start = nodes[index]!;
      while (nodes[index + 1] && nodes[index + 1]!.offset < to) index++;
      const end = nodes[index]!;
      const range = document.createRange();
      range.setStart(start.node, from - start.offset);
      range.setEnd(end.node, to - end.offset);
      ranges.push(range);
      if (ranges.length >= MAX_FIND_MATCHES) break;
    }
    nodes.length = 0;
    text = '';
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if ((node as Element).matches(IGNORED_SELECTOR)) return NodeFilter.FILTER_REJECT;
        return node instanceof HTMLBRElement ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
      return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  while (walker.nextNode() && ranges.length < MAX_FIND_MATCHES) {
    const node = walker.currentNode;
    if (node instanceof HTMLBRElement) {
      flush();
      continue;
    }
    const parent = node.parentElement!;
    const next = parent.closest(BLOCK_SELECTOR);
    if (block !== next) flush();
    block = next;
    nodes.push({ node: node as Text, offset: text.length });
    text += node.nodeValue;
  }
  flush();
  return ranges;
}

function highlight(name: string) {
  const marks = CSS.highlights.get(name) ?? new Highlight();
  CSS.highlights.set(name, marks);
  return marks;
}

export function findInMarkdown(
  root: HTMLElement,
  query: SearchQuery,
  report: (count: FindCount) => void,
) {
  const marks = highlight('dela-find');
  const selected = highlight('dela-find-current');
  selected.priority = 1;
  let ranges: Range[] = [];
  let index = 0;
  let mutationTimer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    for (const range of ranges) marks.delete(range);
    if (ranges[index]) selected.delete(ranges[index]!);
  };
  const select = (next: number, scroll = true) => {
    if (ranges[index]) selected.delete(ranges[index]!);
    index = next;
    const range = ranges[index];
    report({ current: range ? index + 1 : 0, total: ranges.length });
    if (!range) return;
    selected.add(range);
    if (!scroll) return;
    for (let el = range.startContainer.parentElement; el && el !== root; el = el.parentElement) {
      if (el instanceof HTMLDetailsElement) el.open = true;
    }
    const rect = range.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    root.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
    const scroller = range.startContainer.parentElement?.closest(
      'pre, [data-streamdown="table-wrapper"]',
    );
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (rect.left < box.left || rect.right > box.right)
        scroller.scrollLeft += rect.left - box.left - box.width / 3;
    }
  };
  const refresh = (scroll: boolean) => {
    clear();
    ranges = markdownRanges(root, query);
    for (const range of ranges) marks.add(range);
    select(Math.min(index, Math.max(0, ranges.length - 1)), scroll);
  };
  refresh(true);
  // 代码高亮与图表异步挂载时不重设滚动位置，免得抢走用户正在浏览的视口。
  const observer = new MutationObserver(() => {
    if (mutationTimer) clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => {
      mutationTimer = null;
      refresh(false);
    }, MUTATION_DEBOUNCE_MS);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  return {
    step(previous: boolean) {
      if (ranges.length)
        select((index + (previous ? -1 : 1) + ranges.length) % ranges.length, true);
    },
    close() {
      if (mutationTimer) {
        clearTimeout(mutationTimer);
        mutationTimer = null;
      }
      observer.disconnect();
      clear();
    },
  };
}
