import { markdownLanguage } from '@codemirror/lang-markdown';
import type { WorkspaceChat } from '../../../core/protocol/agent';
import { distinguishingFolder } from '../../workspace/view';
import { chatImageSource } from './MessageImage';
import { referenceLabel } from './reference-tokens';

export type SessionResource =
  | { kind: 'file'; key: string; title: string; imageId?: string; hint?: string }
  | { kind: 'web'; key: string; title: string; hint?: string };

// 输入框的 Markdown 解析器负责链接和代码边界。普通文本还要识别 localhost、中文域名等非自动链接。
function messageLinks(text: string, add: (address: string, title?: string) => void) {
  if (!/https?:\/\//i.test(text)) return;
  let start = 0;
  function plainText(end: number) {
    const links = text
      .slice(start, end)
      .matchAll(/https?:\/\/[^\s<>"'`，。；！？、（）【】《》「」“”‘’]+/giu);
    for (const [link] of links) {
      const url = link.replace(/[.,;:!?\]}]+$/u, '');
      add(url.endsWith(')') && !url.includes('(') ? url.slice(0, -1) : url);
    }
  }
  markdownLanguage.parser.parse(text).iterate({
    enter(node) {
      const link =
        node.name === 'Link' || node.name === 'Autolink' || node.name === 'LinkReference';
      if (
        !link &&
        !['Image', 'InlineCode', 'CodeBlock', 'FencedCode', 'HTMLTag', 'HTMLBlock'].includes(
          node.name,
        )
      )
        return;
      plainText(node.from);
      start = node.to;
      if (link) {
        const url = node.node.getChild('URL');
        const label = node.name === 'Link' ? node.node.getChildren('LinkMark')[1] : undefined;
        if (url)
          add(
            text.slice(url.from, url.to).replace(/^<|>$/g, ''),
            label && text.slice(node.from + 1, label.from),
          );
      }
      return false;
    },
  });
  plainText(text.length);
}

/** 只收录本次对话中用户实际发送的资料，最近一次引用排在前面。 */
export function sessionResources(messages: WorkspaceChat['messages']) {
  const items = new Map<string, SessionResource>();
  const filesByName = new Map<string, SessionResource[]>();
  function file(key: string, title: string) {
    if (!key) {
      items.set(`missing:${items.size}`, { kind: 'file', key, title, hint: '缺少路径' });
      return;
    }
    const id = /^(?:[a-z]:[\\/]|\\\\)/i.test(key) ? key.toLowerCase().replaceAll('\\', '/') : key;
    if (items.has(id)) return;
    const item: SessionResource = { kind: 'file', key, title };
    items.set(id, item);
    const sameName = filesByName.get(title) ?? [];
    sameName.push(item);
    filesByName.set(title, sameName);
  }
  function web(address: string, title?: string) {
    if (!/^https?:\/\//i.test(address)) return;
    const url = URL.parse(address);
    if (!url || url.username || url.password) return;
    const key = url.href;
    const label = title?.trim();
    const previous = items.get(key);
    if (previous && (!label || previous.hint)) return;
    items.set(key, {
      kind: 'web',
      key,
      hint: label && label !== url.host && label !== key ? url.host : undefined,
      title: label || address.slice(url.protocol.length + 2),
    });
  }

  for (const message of messages.toReversed()) {
    if (message.role !== 'user') continue;
    for (const { name, path } of message.attachments ?? []) file(path ?? '', name);
    for (const image of message.images ?? []) {
      const id = `image:${image.id}`;
      if (!items.has(id)) {
        items.set(id, {
          kind: 'file',
          key: chatImageSource.key(image),
          title: image.name,
          imageId: image.id,
        });
      }
    }
    for (const source of message.sources ?? []) file(source.key, referenceLabel(source));
    for (const { source } of message.comments ?? []) {
      if (source) web(source.url, source.title);
    }
    messageLinks(message.content, web);
  }
  for (const files of filesByName.values()) {
    if (files.length < 2) continue;
    for (const item of files) {
      item.hint = distinguishingFolder(
        item.key,
        files.filter((other) => other !== item).map((other) => other.key),
      );
    }
  }
  return items;
}
