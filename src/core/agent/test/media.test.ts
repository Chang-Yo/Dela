import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  root: '',
  disabled: false,
  sessions: [] as { file: string }[],
}));
state.root = mkdtempSync(join(tmpdir(), 'dela-media-'));
vi.mock('electron', () => ({
  app: { getPath: () => state.root },
  nativeImage: {},
  dialog: {},
}));
vi.mock('../../capabilities/tools', () => ({
  readDisabledTools: () => new Set(state.disabled ? ['read_document'] : []),
}));
import { provideTestHostPorts } from '../../test/host-mock';
import {
  gcChatMedia,
  readChatAttachment,
  readChatMediaBytes,
  releaseChatAttachments,
  releaseChatMedia,
  stageChatAttachmentPath,
  stageChatMediaFiles,
  stageChatMedia,
} from '../media';

import { composePrompt } from '../session/prompt';
import { splitMeta } from '../session/projection';

it.each([
  ['E:\\project', 'E:\\project\\src\\main.ts', 'E:\\project-other\\notes.txt'],
  ['/home/user/project', '/home/user/project/src/main.ts', '/home/user/project-other/notes.txt'],
])('项目引用按会话目录展示，历史保留原路径：%s', (cwd, inside, outside) => {
  const { prompt } = composePrompt(
    { text: '读取文件', attachments: [], context: [inside, outside], comments: [] },
    'project',
    cwd,
  );
  const body = prompt.slice(prompt.indexOf('</dela-meta>\n') + '</dela-meta>\n'.length);
  expect(body).toContain('- src/main.ts\n');
  expect(body).toContain(`- ${outside}\n`);
  expect(body).not.toContain(inside);
  expect(splitMeta(prompt).meta.sources?.map((source) => source.key)).toEqual([inside, outside]);
});

beforeEach(() => {
  provideTestHostPorts({
    paths: { userData: () => state.root },
    database: () => ({ prepare: () => ({ all: () => state.sessions }) }) as never,
  });
  state.disabled = false;
  state.sessions = [];
});
afterAll(() => rmSync(state.root, { recursive: true, force: true }));

it('项目文档和附件都按会话路径读取，关闭文档工具后仍可引用项目文件', () => {
  const cwd = join(state.root, '课程');
  const path = join(cwd, '资料', '第一章.pdf');
  const input = {
    text: '总结',
    attachments: [],
    context: [path, join(cwd, '笔记.md')],
    comments: [],
  };
  const attachment = { name: '第一章.pdf', kind: 'document' as const, path };
  const { prompt } = splitMeta(composePrompt(input, 'project', cwd, 'turn', [attachment]).prompt);
  expect(prompt).toContain('Files (tools.read in run_code):\n- 笔记.md\n');
  expect(prompt).toContain('Files (read_document to load):\n- 资料/第一章.pdf\n');
  expect(prompt).toContain(JSON.stringify({ name: attachment.name, path: '资料/第一章.pdf' }));
  state.disabled = true;
  const disabled = splitMeta(composePrompt(input, 'project', cwd).prompt).prompt;
  expect(disabled).toContain('资料/第一章.pdf');
  expect(disabled).not.toContain('read_document');
});

it('stages documents as files, retains sent files referenced by sessions, and collects orphan files', async () => {
  const bytes = Buffer.from([80, 75, 3, 4, 255, 0]);
  const view = stageChatMedia('PRP结项汇报_v3(1).pptx.pptx', bytes);
  const attachment = readChatAttachment(view.id);
  expect(readFileSync(attachment.path).equals(bytes)).toBe(true);
  releaseChatAttachments([view.id]);
  expect(existsSync(attachment.path)).toBe(true);
  const session = join(state.root, 'session.jsonl');
  writeFileSync(session, JSON.stringify({ attachments: [{ id: view.id, name: view.name }] }));
  state.sessions = [{ file: session }];
  await gcChatMedia();
  expect(existsSync(attachment.path)).toBe(true);
  state.sessions = [];
  await gcChatMedia();
  expect(existsSync(attachment.path)).toBe(false);
});

it('启动清理期间刚粘贴的截图和刚发送的附件仍可读取', async () => {
  const session = join(state.root, 'history.jsonl');
  writeFileSync(session, '{}');
  state.sessions = [{ file: session }];
  const old = stageChatMedia('旧截图.png', Buffer.from('old'));
  const cleanup = gcChatMedia();
  const bytes = Buffer.from('screenshot');
  const image = stageChatMedia('截图.png', bytes);
  const document = stageChatMedia('笔记.txt', Buffer.from('正文'));
  const { path } = readChatAttachment(document.id);
  releaseChatAttachments([document.id]);
  await cleanup;
  expect(() => readChatMediaBytes(old.id)).toThrow();
  expect(readChatMediaBytes(image.id)).toEqual(bytes);
  expect(readFileSync(path, 'utf8')).toBe('正文');
});

it('无法读完会话时保留历史附件', async () => {
  const image = stageChatMedia('截图.png', Buffer.from('history'));
  state.sessions = [{ file: state.root }];
  await expect(gcChatMedia()).rejects.toThrow();
  expect(readChatMediaBytes(image.id).toString()).toBe('history');
});

it('stages text attachments as readable files and refuses documents while read_document is off', () => {
  const view = stageChatMedia('notes.txt', Buffer.from('正文'));
  expect(readFileSync(readChatAttachment(view.id).path, 'utf8')).toBe('正文');
  releaseChatAttachments([view.id]);
  expect(() => readChatAttachment(view.id)).toThrow('不存在');
  state.disabled = true;
  expect(() => stageChatMedia('file.pptx', Buffer.from('PK'))).toThrow('MinerU Token');
});

it('keeps the picked file path after the message is sent', () => {
  const path = join(state.root, 'original.txt');
  writeFileSync(path, '原文件');
  const [view] = stageChatMediaFiles([path]);
  expect(readChatAttachment(view!.id).path).toBe(path);
  releaseChatAttachments([view!.id]);
  expect(readFileSync(path, 'utf8')).toBe('原文件');
});

it('同名的无路径附件各自保留文件名和内容，移除一个不会影响另一个', () => {
  const first = stageChatMedia('课程安排.txt', Buffer.from('第一版'));
  const second = stageChatMedia('课程安排.txt', Buffer.from('第二版'));
  const a = readChatAttachment(first.id).path;
  const b = readChatAttachment(second.id).path;
  expect(basename(a)).toBe('课程安排.txt');
  expect(basename(b)).toBe('课程安排.txt');
  expect(readFileSync(a, 'utf8')).toBe('第一版');
  releaseChatMedia([first.id]);
  expect(existsSync(a)).toBe(false);
  expect(readFileSync(b, 'utf8')).toBe('第二版');
});

it('拖入有路径的文件时引用原件，移除附件后原件仍可读', () => {
  const path = join(state.root, '课程论文.md');
  writeFileSync(path, '论文');
  const item = stageChatAttachmentPath(path);
  expect(readChatAttachment(item.id).path).toBe(path);
  releaseChatMedia([item.id]);
  expect(readFileSync(path, 'utf8')).toBe('论文');
});

it('图号顺序与发给模型的图片及消息记录一致，同名图片也能区分', () => {
  const bytes = [Buffer.from('first'), Buffer.from('second')];
  const images = bytes.map((data) => {
    const { id, name } = stageChatMedia('截图.png', data);
    return { id, name };
  });
  const text = '比较图 2 与图 1';
  const result = composePrompt(
    { text, images, attachments: [], context: [], comments: [] },
    null,
    state.root,
  );
  expect(result.userText).toBe(text);
  expect(result.images.map((image) => image.data)).toEqual(
    bytes.map((data) => data.toString('base64')),
  );
  expect(result.prompt).toContain(JSON.stringify(images));
});
