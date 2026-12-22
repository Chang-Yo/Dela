import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { helperSession, closeHelper } from '@dela-agent/platform/remote/helper';
import { shellQuote } from '@dela-agent/platform/remote/transport';
import { readRemoteDocument, saveRemoteDocument } from '../../../remotes';
import { remoteNodeId, parseRemoteNodeId } from '../../../remotes/contract';
import { moments, createMoment } from '../moments';

const projectId = randomUUID();
const path = `/tmp/dela-moments-${projectId}-项目 notes`;
const target = {
  host: process.env.DELA_REMOTE_HOST!,
  keyPath: process.env.DELA_REMOTE_KEY ?? null,
};

beforeAll(async () => {
  provideTestHostPorts({
    projects: {
      find: () => ({ name: 'Remote moments', path }),
      local: () => [],
      remoteOf: (id) =>
        id === projectId
          ? { id: projectId, path, remoteId: 'remote', label: 'Remote', target }
          : null,
    },
  });
  await helperSession(target).writeFile(`${path}/paper.pdf`, 'source');
});

afterAll(async () => {
  try {
    await helperSession(target).exec(`rm -rf -- ${shellQuote(path)}`, {
      cwd: '/',
      onData: () => {},
    });
  } finally {
    closeHelper(target);
  }
});

it('resolves chat and PDF moments, creates without overwriting, appends and lists renamed notes', async () => {
  const helper = helperSession(target);
  const source = { entryId: remoteNodeId(projectId, `${path}/paper.pdf`) };
  expect(await moments(source)).toEqual({ projectId, notes: [], reason: null });
  expect((await helper.list(path)).map((entry) => entry.name)).toEqual(['paper.pdf']);

  const first = await createMoment(projectId);
  const notePath = parseRemoteNodeId(first.id)!.path;
  const content = await readRemoteDocument(projectId, target, notePath);
  const text = '> paper.pdf\n>\n> 摘录\n\n备注\n';
  const revision = await saveRemoteDocument(target, notePath, text, content.revision!);
  const appended = `${text}\n> Chat\n>\n> 第二条摘录\n`;
  await saveRemoteDocument(target, notePath, appended, revision);
  const second = await createMoment(projectId);
  expect([first.name, second.name]).toEqual(['Note.md', 'Note-1.md']);
  expect((await helper.readFile(notePath)).toString()).toBe(appended);

  const renamed = `${path}/Moments/重命名.md`;
  await helper.exec(`mv -- ${shellQuote(notePath)} ${shellQuote(renamed)}`, {
    cwd: '/',
    onData: () => {},
  });
  const notes = [second, { id: remoteNodeId(projectId, renamed), name: '重命名.md' }];
  expect((await moments(source)).notes).toEqual(notes);
  expect((await moments({ projectId })).notes).toEqual(notes);
});

it('拒绝使用旧版本覆盖远程笔记，并能取回完整的新版本', async () => {
  const file = path + '/notes.md';
  await helperSession(target).writeFile(file, '第一版');
  const original = await readRemoteDocument(projectId, target, file);
  await helperSession(target).writeFile(file, 'Agent 第二版');
  await expect(saveRemoteDocument(target, file, '学生草稿', original.revision!)).rejects.toThrow();
  expect((await readRemoteDocument(projectId, target, file)).text).toBe('Agent 第二版');
});
