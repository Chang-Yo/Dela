// 一轮提问交给模型的内容：主会话与旁问共用。
import { randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import type { ImageContent } from '@earendil-works/pi-ai';
import type { ChatAskInput } from '../../protocol/agent';
import { readLegacyChatImages } from '../../protocol/chat-input';
import { isDocumentName } from '../../protocol/files';
import { readDisabledTools } from '../../capabilities/tools';
import { hostPorts } from '../../ports';
import { readChatAttachment, readChatMediaBytes } from '../media';
import { encodeMeta } from './projection';

const imageMime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const sourcesBlock = (keys: string[], action: string) =>
  keys.length ? `Files (${action}):\n${keys.map((key) => `- ${key}`).join('\n')}\n` : '';
const materialsBlock = (materials: ChatAskInput['materials']) =>
  materials?.length ? `Reference material:\n${JSON.stringify(materials)}\n` : '';

export function promptSources(input: ChatAskInput) {
  return input.context.map((key, index) => ({ key, title: input.contextTitles?.[index] ?? key }));
}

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
    if (relative === '..' || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative))
      return path;
    const local = paths === win32 ? relative.replaceAll('\\', '/') : relative;
    return local.startsWith('@') || local.startsWith('~/') ? `./${local}` : local || '.';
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
  const hasWeb = comments.some((item) => item.source);
  if (!userText && !images.length && !attachments.length && !comments.length)
    throw new Error('请输入内容或添加文件');
  const sources = promptSources(input);
  const files: string[] = [];
  const documents: string[] = [];
  for (const key of input.context) {
    const group = isDocumentName(key) ? documents : files;
    group.push(displayPath(key));
  }
  const remote =
    (attachments.length || documents.length) &&
    projectId &&
    hostPorts().projects.remoteOf(projectId);
  if (attachments.length && remote)
    throw new Error('本地附件目前只支持本机会话，请切换到随聊或本地项目');
  const hasDocuments = documents.length > 0 || attachments.some((file) => file.kind === 'document');
  const documentAction =
    hasDocuments && (remote || readDisabledTools().has('read_document'))
      ? 'document parsing unavailable in this session'
      : 'read_document to load';
  const sessions = input.sessions ?? [];
  const capabilities = input.capabilities ?? [];
  const servers = capabilities.filter((item) => item.kind === 'mcp').map((item) => item.name);
  const meta = {
    turnId,
    body: userText,
    ...(input.materials?.length ? { materials: input.materials } : {}),
    ...(sources.length ? { sources } : {}),
    ...(sessions.length ? { sessions } : {}),
    ...(capabilities.length ? { capabilities } : {}),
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
    servers.length
      ? `Use tool_search with server set to each requested MCP server name ${JSON.stringify(servers)}, then call the matching tools in run_code. If unavailable, tell the user.\n`
      : '',
    sourcesBlock(files, 'tools.read in run_code'),
    sourcesBlock(documents, documentAction),
    sessions.length
      ? `Conversations (tools.session_read in run_code):\n${sessions.map((s) => `- ${s.title} (sessionId: ${s.id})`).join('\n')}\n`
      : '',
    ...attachments.map(
      ({ name, path, kind }) =>
        `Attachment (${kind === 'document' ? documentAction : 'tools.read in run_code'}): ${JSON.stringify({ name, path: displayPath(path!) })}\n`,
    ),
    comments.some((item) => !item.source) ? 'Comments quote earlier conversation replies.\n' : '',
    hasWeb
      ? 'Dela internal browser. A web-element is a saved selection and a web-page identifies a tab. Answer the user-comment and question below.\n'
      : '',
    hasWeb && readDisabledTools().has('browser_read')
      ? 'Live reading is disabled. Use only the supplied snapshot for page state.\n'
      : '',
    ...comments.map(({ quote, comment, source }) => {
      if (!source)
        return `<comment>\n<quote>\n${quote.replace(/<(?=\/?(?:quote|comment|web-element|web-page|user-comment)\b)/gi, '&lt;')}\n</quote>\n${comment}\n</comment>\n`;
      const data = JSON.stringify({
        ...source,
        ...(source.type === 'web-element' ? { excerpt: quote } : {}),
      }).replaceAll('<', '\\u003c');
      return (
        `<${source.type}>\n${data}\n</${source.type}>\n` +
        (comment ? `<user-comment>\n${comment}\n</user-comment>\n` : '')
      );
    }),
    userText,
  ].join('');
  return { prompt, userText, images, attachments, comments, turnId };
}
