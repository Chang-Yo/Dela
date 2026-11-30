// 内联图片预览同步镜像：编辑器里的 CodeMirror 图片 chip 不在 React 里，只能同步读取；
// 消息里的缩略图走 ['chat', 'media', id] 查询，拉取结果同时写回这里。
import {
  CHAT_ATTACHMENT_MAX,
  CHAT_DOCUMENT_MAX_BYTES,
  CHAT_TEXT_ATTACHMENT_MAX_BYTES,
  chatFileKindOfFile,
} from '../../../core/protocol/chat-input';
import { agentClient, chatClient } from './client';

const previews = new Map<string, string>();

export function setChatMediaPreview(id: string, url: string | null): void {
  if (url) previews.set(id, url);
}

/** 释放暂存附件；失败只会留下待清理的临时文件，不打扰用户。 */
export function releaseChatMedia(ids: string[]): void {
  if (ids.length) void agentClient['release-media']({ ids }).catch(() => {});
}

export function getChatMediaPreview(id: string): string | undefined {
  return previews.get(id);
}

export async function fetchChatMediaPreview(id: string): Promise<string | null> {
  const url = await agentClient['read-media-preview']({ id });
  setChatMediaPreview(id, url);
  return url;
}

export async function stageAttachmentFile(file: File, count: number) {
  if (!window.dela) throw new Error('附件仅在桌面端可用');
  if (count >= CHAT_ATTACHMENT_MAX) throw new Error(`附件最多 ${CHAT_ATTACHMENT_MAX} 个`);
  const path = window.dela.pathForFile(file);
  if (path) return chatClient.attachFile(path);
  const limit =
    (await chatFileKindOfFile(file)) === 'text'
      ? CHAT_TEXT_ATTACHMENT_MAX_BYTES
      : CHAT_DOCUMENT_MAX_BYTES;
  if (file.size > limit) throw new Error(`附件超过 ${limit / 1024 / 1024} MB 上限`);
  return agentClient['stage-media']({
    name: file.name,
    bytes: new Uint8Array(await file.arrayBuffer()),
  });
}
