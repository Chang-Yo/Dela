import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_DOCUMENT_MAX_BYTES,
  CHAT_TEXT_ATTACHMENT_MAX_BYTES,
  chatFileKindOfFile,
} from '@dela-agent/platform/protocol/chat-input';
import { agentClient, chatClient } from './client';

/** 释放暂存附件；失败只会留下待清理的临时文件，不打扰用户。 */
export function releaseChatMedia(ids: string[]): void {
  if (ids.length) void agentClient['release-media']({ ids }).catch(() => {});
}

export async function stageAttachmentFile(file: File) {
  if (!window.dela) throw new Error('附件仅在桌面端可用');
  const path = window.dela.pathForFile(file);
  if (path) return chatClient.attachFile(path);
  const kind = await chatFileKindOfFile(file);
  const limit =
    kind === 'image'
      ? CHAT_IMAGE_MAX_BYTES
      : kind === 'text'
        ? CHAT_TEXT_ATTACHMENT_MAX_BYTES
        : CHAT_DOCUMENT_MAX_BYTES;
  if (file.size > limit) throw new Error(`附件超过 ${limit / 1024 / 1024} MB 上限`);
  return agentClient['stage-media']({
    name: file.name,
    bytes: new Uint8Array(await file.arrayBuffer()),
  });
}
