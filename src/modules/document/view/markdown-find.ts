import type { SearchQuery } from '@codemirror/search';
import { Text as EditorText } from '@codemirror/state';
import type { FindCount } from './DocumentFind';

// 同一段落的换色、加粗和链接可以拆成多个文本节点，查找时仍是一句话。
export function markdownRanges(root: HTMLElement, query: SearchQuery) {
  const ranges: Range[] = [];
  const nodes: { node: Text; offset: number }[] = [];
  let text = '';
  let block: Element | null = null;
  const flush = () => {
    if (!text) return;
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
    }
    nodes.length = 0;
    text = '';
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node instanceof HTMLBRElement) flush();
    if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue) continue;
    const parent = node.parentElement!;
    if (
      parent.closest(
        '[hidden], .katex-mathml, script, style, button:not([data-streamdown="link"]), [data-streamdown="code-block-header"]',
      )
    )
      continue;
    const next = parent.closest(
      'p,h1,h2,h3,h4,h5,h6,li,th,td,dt,dd,pre,div,summary,blockquote,figcaption',
    );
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
  const clear = () => {
    for (const range of ranges) marks.delete(range);
    if (ranges[index]) selected.delete(ranges[index]!);
  };
  const select = (next: number) => {
    if (ranges[index]) selected.delete(ranges[index]!);
    index = next;
    const range = ranges[index];
    report({ current: range ? index + 1 : 0, total: ranges.length });
    if (!range) return;
    selected.add(range);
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
  const refresh = () => {
    clear();
    ranges = markdownRanges(root, query);
    for (const range of ranges) marks.add(range);
    select(Math.min(index, Math.max(0, ranges.length - 1)));
  };
  refresh();
  const observer = new MutationObserver(refresh);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  return {
    step(previous: boolean) {
      if (ranges.length) select((index + (previous ? -1 : 1) + ranges.length) % ranges.length);
    },
    close() {
      observer.disconnect();
      clear();
    },
  };
}
