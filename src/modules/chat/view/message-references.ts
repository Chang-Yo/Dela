import { SKIP, visit } from 'unist-util-visit';
import { defaultRehypePlugins, type AllowElement, type StreamdownProps } from 'streamdown';
import { fileIconUrl } from '../../workspace/view';
import type { ChatReference } from './drafts';
import { referenceLabel, type ReferenceToken } from './reference-tokens';

type Children = Parameters<AllowElement>[0]['children'];

// Markdown 只解析正文，避免把标题里的 <iostream>、反引号或图片当成标记。
// 用正文中不存在的对象替换符标出位置，排版后再以纯文本放回引用。
export function messageMarkdown(
  text: string,
  tokens: ReferenceToken[],
): Pick<StreamdownProps, 'children' | 'rehypePlugins'> {
  if (!tokens.length) return { children: text };
  let marker = '\uFFFC';
  while (text.includes(marker)) marker += marker;
  let children = '';
  let offset = 0;
  const refs = tokens.map(({ start, end, ref }, i) => {
    children += text.slice(offset, start) + marker + i + marker;
    offset = end;
    return { ref, raw: text.slice(start, end) };
  });
  return {
    children: children + text.slice(offset),
    rehypePlugins: [
      ...Object.values(defaultRehypePlugins),
      [inlineMessageReferences, { marker, refs }],
    ],
  };
}

function inlineMessageReferences({
  marker,
  refs,
}: {
  marker: string;
  refs: { ref: ChatReference; raw: string }[];
}) {
  const pattern = new RegExp(`${marker}(\\d+)${marker}`, 'g');
  function replace(children: Children, literal = false): Children {
    return children.flatMap((child): Children => {
      if (child.type === 'element') {
        const keep = literal || ['pre', 'code', 'a'].includes(child.tagName);
        return [{ ...child, children: replace(child.children, keep) }];
      }
      if (child.type !== 'text' || !child.value.includes(marker)) return [child];
      const result: Children = [];
      let offset = 0;
      for (const match of child.value.matchAll(pattern)) {
        const item = refs[Number(match[1])];
        if (!item) continue;
        result.push({ type: 'text', value: child.value.slice(offset, match.index) });
        offset = match.index + match[0].length;
        if (literal) {
          result.push({ type: 'text', value: item.raw });
          continue;
        }
        const { ref } = item;
        result.push({
          type: 'element',
          tagName: 'dela-inline-reference',
          properties: {
            title: ref.key,
            'data-kind': ref.session ? 'session' : 'file',
          },
          children: [{ type: 'text', value: referenceLabel(ref) }],
        });
      }
      result.push({ type: 'text', value: child.value.slice(offset) });
      return result;
    });
  }
  return (root: { children: Children }) => {
    root.children = replace(root.children);
  };
}

// 回答只识别“路径:行号”。反引号可包住含空格的路径，现有链接和整段代码保持原样。
// Streamdown 按插件名和参数缓存解析器，显式传入会话 ID 才能按所属会话打开文件。
export function inlineFileLinks(sessionId: string) {
  return (root: { type: 'root'; children: Children }) => {
    visit(root, (node, index, parent) => {
      if (node.type === 'element' && ['pre', 'a'].includes(node.tagName)) return SKIP;
      if (index === undefined || !parent || node.type !== 'text' || !node.value.includes(':'))
        return;
      const inline = parent.type === 'element' && parent.tagName === 'code';
      const tokens = inline ? /^.+$/gu : /[^\s,;!?(){}[\]<>"'，。；！？、（）【】「」《》“”：]+/gu;
      const result: Children = [];
      let offset = 0;
      for (const token of node.value.matchAll(tokens)) {
        const text = token[0].replace(/\.$/, '');
        const match = /^((?:[a-z]:[\\/])?[^:*?"<>|]+):([1-9]\d{0,8})$/i.exec(text);
        if (!match) continue;
        const path = match[1]!;
        if (/^[\\/]{2}/.test(path) || !/[\\/]|\.[\p{L}_][\p{L}\d_-]*$/u.test(path)) continue;
        // 普通正文中不猜中英文交界，裸文件名也只认文件树已知的类型，避免把域名端口当成位置。
        if (
          !inline &&
          (/^\p{Script=Han}+[a-z\d_]/iu.test(path) || (!/[\\/]/.test(path) && !fileIconUrl(path)))
        )
          continue;
        if (token.index > offset)
          result.push({ type: 'text', value: node.value.slice(offset, token.index) });
        result.push({
          type: 'element',
          tagName: 'dela-inline-reference',
          properties: { title: path, 'data-session': sessionId, 'data-line': Number(match[2]) },
          children: [{ type: 'text', value: text.split(/[\\/]/).at(-1) || text }],
        });
        offset = token.index + text.length;
      }
      if (!offset) return;
      if (offset < node.value.length)
        result.push({ type: 'text', value: node.value.slice(offset) });
      parent.children.splice(index, 1, ...result);
      return index + result.length;
    });
  };
}
