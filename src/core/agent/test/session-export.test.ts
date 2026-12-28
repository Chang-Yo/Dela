import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const boundary = vi.hoisted(() => ({
  root: '',
  file: '',
  save: vi.fn<() => Promise<string | null>>(async () => null),
}));

vi.mock('electron', () => ({
  app: { getPath: () => boundary.root, isPackaged: false },
  shell: {},
  nativeImage: {},
}));

import { provideTestHostPorts } from '../../test/host-mock';

import { exportSession } from '../session-export';

beforeEach(async () => {
  boundary.root = await mkdtemp(join(tmpdir(), 'dela-session-export-'));
  boundary.file = join(boundary.root, 'pi.jsonl');
  boundary.save.mockReset();
  provideTestHostPorts({
    paths: { userData: () => boundary.root, home: () => boundary.root },
    database: () =>
      ({
        prepare: () => ({ get: () => ({ file: boundary.file, title: '项目/会话' }) }),
      }) as never,
    desktop: {
      readBrowser: vi.fn(async () => ({ tabs: [] })),
      pickFiles: vi.fn(async () => []),
      pickSavePath: boundary.save,
      reveal: vi.fn(),
      open: vi.fn(async () => {}),
      trash: vi.fn(async () => {}),
      sendToWindows: vi.fn(),
    },
  });
});
afterEach(() => rm(boundary.root, { recursive: true, force: true }));

function unzipSmallFixture(zip: Buffer) {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const files = new Map<string, Buffer>();
  let cursor = zip.readUInt32LE(end + 16);
  while (cursor < end) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = zip.readUInt16LE(cursor + 10);
    const size = zip.readUInt32LE(cursor + 20);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const local = zip.readUInt32LE(cursor + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bytes = zip.subarray(start, start + size);
    const name = zip.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    files.set(name, method === 8 ? inflateRawSync(bytes) : bytes);
    cursor += 46 + nameLength + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
  }
  return files;
}

it.each([false, true])('导出当前分支及附件，兼容独立元数据：%s', async (separateMeta) => {
  const documentId = '00000000-0000-4000-8000-000000000001';
  const missingId = '00000000-0000-4000-8000-000000000002';
  const textId = '00000000-0000-4000-8000-000000000003';
  const documentName = '讲'.repeat(65) + '.PDF';
  const documentPath = join(boundary.root, documentName);
  const attachments = [
    { id: textId, name: '说明.txt' },
    { id: documentId, name: documentName, path: documentPath },
    { id: missingId, name: '缺失.docx' },
  ];
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAxkAAAAASUVORK5CYII=',
    'base64',
  );
  const image = { type: 'image', mimeType: 'image/png', data: png.toString('base64') };
  const sources = [{ key: 'src/example.m', title: 'src/example.m' }];
  const comments = [{ quote: '之前的回复', comment: '继续说明' }];
  const meta = {
    body: '请继续\n用 MATLAB',
    attachments,
    images: [{ name: '图.png' }],
    sources,
    comments,
  };
  const timestamp = new Date().toISOString();
  const message = (id: string, parentId: string | null, payload: Record<string, unknown>) => ({
    type: 'message',
    id,
    parentId,
    timestamp,
    message: { timestamp: 1, ...payload },
  });
  const records = [
    { type: 'session', version: 3, id: 'test', timestamp, cwd: boundary.root },
    message('a', null, { role: 'user', content: '共同历史' }),
    message('old', 'a', { role: 'user', content: '已放弃的 Python 分支' }),
    {
      type: 'compaction',
      id: 'compact',
      parentId: 'a',
      timestamp,
      summary: '内部压缩摘要',
      firstKeptEntryId: 'a',
      tokensBefore: 10,
    },
    message('b', 'compact', {
      role: 'user',
      content: [
        {
          type: 'text',
          text: separateMeta
            ? meta.body
            : '<dela-meta>' + JSON.stringify(meta) + '</dela-meta>\n' + meta.body,
        },
        image,
      ],
    }),
    ...(separateMeta
      ? [
          {
            type: 'custom',
            id: 'meta',
            parentId: 'b',
            timestamp,
            customType: 'dela-user-meta',
            data: meta,
          },
        ]
      : []),
    message('c', separateMeta ? 'meta' : 'b', {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '内部推理' },
        { type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'example.m' } },
      ],
    }),
    message('d', 'c', {
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: 'read',
      isError: false,
      content: [{ type: 'text', text: '执行结果' }, image],
      details: { internal: '内部工具详情' },
    }),
    message('e', 'd', { role: 'assistant', content: [{ type: 'text', text: '可继续执行。' }] }),
  ];
  const session = records.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
  await writeFile(boundary.file, session);
  const path = join(boundary.root, '导出.zip');
  await writeFile(path, 'existing ZIP chosen for replacement');
  boundary.save.mockResolvedValue(path);

  await expect(exportSession('test', null)).resolves.toEqual({
    saved: true,
  });
  const files = unzipSmallFixture(await readFile(path));
  expect(files.get('media/1.png')).toEqual(png);
  expect(files.get('media/2.png')).toEqual(png);
  expect([...files.keys()].sort()).toEqual(['media/1.png', 'media/2.png', 'session.jsonl']);
  const log = files.get('session.jsonl')!.toString('utf8');
  const lines = log
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(lines.map(({ type }) => type)).toEqual([
    'session',
    'user',
    'user',
    'tool_call',
    'tool_result',
    'assistant',
  ]);
  expect(lines[2]).toMatchObject({
    text: meta.body,
    sources,
    comments,
    images: [{ path: 'media/1.png' }],
    files: [
      { name: '说明.txt', path: null },
      { name: documentName, path: documentPath },
      { name: '缺失.docx', path: null },
    ],
  });
  expect(lines[4]).toMatchObject({
    callId: lines[3].id,
    text: '执行结果',
    images: [{ path: 'media/2.png' }],
  });
  expect(log).not.toMatch(/已放弃|内部|dela-meta|已删除路径/);
  expect(await readFile(boundary.file, 'utf8')).toBe(session);
  expect((await readdir(boundary.root)).some((name) => name.startsWith('.dela-export-'))).toBe(
    false,
  );
});
