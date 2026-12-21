import { SNIFF_BYTES, formatByName, imageMimeOf, isTextContent } from './files.js';

export const CHAT_IMAGE_MAX = 6;
export const CHAT_ATTACHMENT_MAX = 5;
export const CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CHAT_TEXT_ATTACHMENT_MAX_BYTES = 1024 * 1024;
export const CHAT_DOCUMENT_MAX_BYTES = 128 * 1024 * 1024;

// 视觉模型普遍接受的位图格式；svg 按文本附件、bmp 交给文档 skill。
const chatImageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** 兼容旧版客户端和本地草稿中嵌在正文里的图片。 */
export function readLegacyChatImages(text: string) {
  const images: { id: string; name: string }[] = [];
  const body = text.replace(
    /!\[([^\]\n]*)\]\(dela-img:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/g,
    (_, name: string, id: string) => {
      images.push({ id, name });
      return '';
    },
  );
  return { text: body, images };
}

/** 附件分流：位图走图片附件；PDF/Office 与读不成文本的交文档 skill；其余按文本附件。 */
export function chatFileKind(
  name: string,
  head: Uint8Array,
  truncated = false,
): 'image' | 'text' | 'document' {
  const format = formatByName(name);
  if (format === 'image' && chatImageMimes.has(imageMimeOf(name) ?? '')) return 'image';
  if (format === 'markdown') return 'text';
  if (format && format !== 'image') return 'document';
  return isTextContent(head, truncated) ? 'text' : 'document';
}

export async function chatFileKindOfFile(file: File): Promise<'image' | 'text' | 'document'> {
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  return chatFileKind(file.name, head, file.size > SNIFF_BYTES);
}
