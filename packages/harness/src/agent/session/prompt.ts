// 一轮提问交给模型的内容：主会话与旁问共用。
import { randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import type { ImageContent } from '@earendil-works/pi-ai';
import type { ChatAskInput } from '@dela-agent/platform/protocol/agent';
import { readLegacyChatImages } from '@dela-agent/platform/protocol/chat-input';
import { hostPorts } from '@dela-agent/platform/ports';
import { readChatAttachment, readChatMediaBytes } from '../media';
import { encodeMeta } from './projection';

const imageMime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const sourcesBlock = (keys: string[]) =>
  `Files (read to load):\n${keys.map((key) => `- ${key}`).join('\n')}\n`;
const materialsBlock = (materials: ChatAskInput['materials']) =>
  materials?.length ? `Reference material:\n${JSON.stringify(materials)}\n` : '';
export function composePrompt(
  input: ChatAskInput,
  projectId: string | null,
  cwd: string,
  turnId: string = randomUUID(),
  previousFiles: { id?: string; name: string; path?: string; kind?: 'document' | 'text' }[] = [],
) {
  const paths = cwd.startsWith('/') ? posix : win32;
  const displayPath = (path: string) => {
    if (projectId === null || !paths.isAbsolute(path)) return path;
    const relative = paths.relative(cwd, path);
    return relative === '..' || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative)
      ? path
      : (paths === win32 ? relative.replaceAll('\\', '/') : relative) || '.';
  };
  const content = input.images
    ? { text: input.text, images: input.images }
    : readLegacyChatImages(input.text);
  const userText = content.text.trim();
  const images: ImageContent[] = content.images.map(({ id, name }) => ({
    type: 'image',
    mimeType: imageMime[name.split('.').at(-1)!.toLowerCase()] ?? 'image/png',
    data: readChatMediaBytes(id).toString('base64'),
  }));
  const attachments = [
    ...previousFiles.filter((file) => file.path),
    ...input.attachments.map((id) => ({ id, ...readChatAttachment(id) })),
  ];
  const { comments } = input;
  if (!userText && !images.length && !attachments.length && !comments.length)
    throw new Error('请输入内容或添加文件');
  if (attachments.length && projectId && hostPorts().projects.remoteOf(projectId))
    throw new Error('本地附件目前只支持本机会话，请切换到随聊或本地项目');
  // @ 引用即路径：只告诉模型路径，读取由模型用 read 自主完成（pull 模型）。
  const sources = input.context.map((key, index) => ({
    key,
    title: input.contextTitles?.[index] ?? key,
  }));
  const sessions = input.sessions ?? [];
  const meta = {
    turnId,
    body: userText,
    ...(input.materials?.length ? { materials: input.materials } : {}),
    ...(sources.length ? { sources } : {}),
    ...(sessions.length ? { sessions } : {}),
    ...(images.length ? { images: content.images } : {}),
    ...(attachments.length
      ? {
          attachments: attachments.map(({ id, name, path, kind }) => ({
            id,
            name,
            path,
            kind,
          })),
        }
      : {}),
    ...(comments.length ? { comments } : {}),
  };
  const prompt = [
    encodeMeta(meta),
    materialsBlock(input.materials),
    sources.length ? sourcesBlock(sources.map(({ key }) => displayPath(key))) : '',
    sessions.length
      ? `Conversations (session_read to load):\n${sessions.map((s) => `- ${s.title} (sessionId: ${s.id})`).join('\n')}\n`
      : '',
    ...attachments.map(
      ({ name, path, kind }) =>
        `Attachment (${kind === 'document' ? 'read_document' : 'read'} to load): ${JSON.stringify(kind === 'document' ? { name, ref: { type: 'workspace', id: path } } : { name, path: displayPath(path!) })}\n`,
    ),
    comments.length
      ? `User feedback on earlier replies:\n${comments
          .map(
            ({ quote, comment }) =>
              `<comment>\n<quote>\n${quote}\n</quote>\n${comment}\n</comment>\n`,
          )
          .join('')}`
      : '',
    userText,
  ].join('');
  return { prompt, userText, images, attachments, comments, turnId };
}
