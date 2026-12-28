import { createWriteStream } from 'node:fs';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ImageContent } from '@earendil-works/pi-ai';
import { ZipFile } from 'yazl';
import { sessionExportBranch } from './session/commands';
import { textOf } from './session/projection';
import { messageMetadata, readUserMessage } from './session/message-meta';
import { row } from './session/store';
import { hostPorts, type ClientHandle } from '../ports';

const imageExtensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function safeName(name: string) {
  return Array.from(name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_'))
    .slice(0, 60)
    .join('')
    .replace(/[. ]+$/g, '');
}

export async function exportSession(id: string, owner: ClientHandle | null) {
  const { title } = row(id);
  const filePath = await hostPorts().desktop.pickSavePath(owner, {
    title: '导出会话',
    defaultPath: 'Dela - ' + (safeName(title) || '会话') + '.zip',
    extension: 'zip',
  });
  if (!filePath) return { saved: false };
  if (!filePath.toLowerCase().endsWith('.zip')) throw new Error('请选择 .zip 保存位置');

  const branch = await sessionExportBranch(id);
  if (!branch.some((entry) => entry.type === 'message'))
    throw new Error('这个会话还没有可导出的记录');
  const staging = await mkdtemp(join(dirname(filePath), '.dela-export-'));
  const temporaryZip = join(staging, 'session.zip');
  try {
    await writeSessionArchive(temporaryZip, title, branch);
    await rename(temporaryZip, filePath);
    return { saved: true };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function writeSessionArchive(
  path: string,
  title: string,
  branch: Awaited<ReturnType<typeof sessionExportBranch>>,
) {
  const zip = new ZipFile();
  const records: unknown[] = [{ type: 'session', version: 1, title }];
  let imageNumber = 0;
  const addImage = (image: ImageContent, name?: string) => {
    const extension = imageExtensions[image.mimeType] ?? 'bin';
    const path = 'media/' + ++imageNumber + '.' + extension;
    zip.addReadStreamLazy(path, { compress: false }, (open) =>
      open(null, Readable.from(Buffer.from(image.data, 'base64'))),
    );
    return { path, name, mimeType: image.mimeType };
  };

  const metadata = messageMetadata(branch);
  for (const entry of branch) {
    if (entry.type !== 'message') continue;
    const message = entry.message;
    const { timestamp } = message;
    if (message.role === 'user') {
      const { meta, text } = readUserMessage(message, metadata.get(entry.id));
      const images = (typeof message.content === 'string' ? [] : message.content)
        .filter((block) => block.type === 'image')
        .map((image, index) => addImage(image, meta.images?.[index]?.name));
      const files = (meta.attachments ?? []).map(({ name, path }) => ({
        name,
        path: path ?? null,
      }));
      records.push({
        type: 'user',
        timestamp,
        turnId: meta.turnId,
        text,
        images,
        files,
        comments: meta.comments,
        sources: meta.sources,
        materials: meta.materials,
        sessions: meta.sessions,
        capabilities: meta.capabilities,
      });
    } else if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'text' && block.text)
          records.push({ type: 'assistant', timestamp, text: block.text });
        if (block.type === 'toolCall')
          records.push({
            type: 'tool_call',
            timestamp,
            id: block.id,
            name: block.name,
            arguments: block.arguments,
          });
      }
    } else if (message.role === 'toolResult') {
      records.push({
        type: 'tool_result',
        timestamp,
        callId: message.toolCallId,
        name: message.toolName,
        isError: message.isError,
        nestedCalls: message.nestedCalls && {
          complete: message.nestedCalls.complete,
          calls: message.nestedCalls.calls.map(({ id, name, status, durationMs }) => ({
            id,
            name,
            status,
            durationMs,
          })),
        },
        text: textOf(message.content),
        images: message.content
          .filter((block) => block.type === 'image')
          .map((image) => addImage(image)),
      });
    }
  }

  zip.addBuffer(
    Buffer.from(records.map((record) => JSON.stringify(record)).join('\n') + '\n'),
    'session.jsonl',
  );
  const output = createWriteStream(path, { flags: 'wx' });
  zip.on('error', (error) => output.destroy(error));
  const written = pipeline(zip.outputStream, output);
  zip.end();
  await written;
}
