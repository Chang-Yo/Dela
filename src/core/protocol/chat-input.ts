import { SNIFF_BYTES, formatByName, imageMimeOf, isDocumentName, isTextContent } from './files';

export const CHAT_IMAGE_MAX = 6;
export const CHAT_ATTACHMENT_MAX = 5;
export const CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CHAT_TEXT_ATTACHMENT_MAX_BYTES = 1024 * 1024;
export const CHAT_DOCUMENT_MAX_BYTES = 128 * 1024 * 1024;

// 视觉模型普遍接受的位图格式，SVG 按文本附件读取。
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

export function chatFileKind(
  name: string,
  head: Uint8Array,
  truncated = false,
): 'image' | 'text' | 'document' {
  const format = formatByName(name);
  if (format === 'image' && chatImageMimes.has(imageMimeOf(name) ?? '')) return 'image';
  if (isDocumentName(name)) return 'document';
  if (format === 'markdown' || isTextContent(head, truncated)) return 'text';
  throw new Error('不支持的附件格式，请选择文本、图片、PDF 或 Office 文档');
}

export async function chatFileKindOfFile(file: File): Promise<'image' | 'text' | 'document'> {
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  return chatFileKind(file.name, head, file.size > SNIFF_BYTES);
}
