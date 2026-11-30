import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { helperSession } from '../helper';
import { shellQuote } from '../transport';
import { fileChangeDetailSchema } from '../../protocol/agent';

const target = { host: process.env.DELA_REMOTE_HOST!, keyPath: process.env.DELA_REMOTE_KEY };
const cwd = `/tmp/dela-changes-${randomUUID()}`;
const helper = helperSession(target);
const run = async (script: string) => {
  const output: Buffer[] = [];
  const result = await helper.exec(script, { cwd: '/', onData: (chunk) => output.push(chunk) });
  expect(result.code, Buffer.concat(output).toString()).toBe(0);
};

beforeAll(async () => {
  await run(`mkdir -p ${shellQuote(cwd)}`);
  for (const path of ['tracked.txt', 'deleted.txt', 'staged.txt', 'nested/a b.txt'])
    await helper.writeFile(`${cwd}/${path}`, Buffer.from('before\n'));
  await run(
    `cd ${shellQuote(cwd)} && git init -q -b main && git add . && git -c user.name=Dela -c user.email=test@example.invalid commit -qm fixture`,
  );
  await helper.writeFile(`${cwd}/staged.txt`, Buffer.from('staged\n'));
  await run(`cd ${shellQuote(cwd)} && git add staged.txt && rm deleted.txt`);
  await helper.writeFile(`${cwd}/staged.txt`, Buffer.from('after-stage\n'));
  await helper.writeFile(`${cwd}/tracked.txt`, Buffer.from('after\n'));
  await helper.writeFile(`${cwd}/nested/a b.txt`, Buffer.from('nested after\n'));
  await helper.writeFile(`${cwd}/new file.txt`, Buffer.from('new content\n'));
  await helper.writeFile(`${cwd}/binary.bin`, Buffer.from([0, 255, 1]));
  await helper.writeFile(`${cwd}/large.txt`, Buffer.alloc(1024 * 1024 + 1, 65));
}, 120_000);

afterAll(async () => run(`rm -rf ${shellQuote(cwd)}`));

it('读取分支和相对 HEAD 的净变化，包括暂存、未暂存及未跟踪文件', async () => {
  const summary = await helper.readUncommittedChanges(cwd);
  expect(summary).toMatchObject({ available: true, branch: 'main', repositoryRoot: cwd });
  expect(summary.files.map(({ path, status }) => [path, status])).toEqual([
    ['binary.bin', 'added'],
    ['deleted.txt', 'deleted'],
    ['large.txt', 'added'],
    ['nested/a b.txt', 'modified'],
    ['new file.txt', 'added'],
    ['staged.txt', 'modified'],
    ['tracked.txt', 'modified'],
  ]);
  expect(await helper.readUncommittedFileChange(cwd, 'staged.txt')).toMatchObject({
    before: 'before\n',
    after: 'after-stage\n',
    textDiff: true,
  });
  expect(await helper.readUncommittedFileChange(cwd, 'new file.txt')).toMatchObject({
    before: null,
    after: 'new content\n',
    status: 'added',
    textDiff: true,
  });
  expect(await helper.readUncommittedFileChange(cwd, 'deleted.txt')).toMatchObject({
    before: 'before\n',
    after: null,
    status: 'deleted',
    textDiff: true,
  });
});

it('二进制和大文件只给变更标记，项目子目录只列自己的变化', async () => {
  for (const path of ['binary.bin', 'large.txt'])
    expect(await helper.readUncommittedFileChange(cwd, path)).toMatchObject({
      textDiff: false,
      patch: null,
    });
  const nested = await helper.readUncommittedChanges(`${cwd}/nested`);
  expect(nested.files.map((file) => file.path)).toEqual(['a b.txt']);
  const detail = await helper.readUncommittedFileChange(`${cwd}/nested`, 'a b.txt');
  expect(detail).toMatchObject({ before: 'before\n', after: 'nested after\n', textDiff: true });
  expect(detail.patch).toContain('+nested after');
  expect(fileChangeDetailSchema.safeParse(detail).success).toBe(true);
});

it('非仓库和没有首个提交的仓库都能明确读取', async () => {
  const fresh = `${cwd}/fresh`;
  await run(`mkdir -p ${shellQuote(fresh)}`);
  expect(await helper.readUncommittedChanges('/tmp', false)).toMatchObject({
    available: false,
    reason: 'not-git',
  });
  await run(`git -C ${shellQuote(fresh)} init -q -b initial`);
  await helper.writeFile(`${fresh}/first.txt`, Buffer.from('first\n'));
  const summary = await helper.readUncommittedChanges(fresh);
  expect(summary).toMatchObject({ available: true, branch: 'initial', head: null });
  expect(summary.files.map((file) => file.path)).toEqual(['first.txt']);
  expect(await helper.readUncommittedFileChange(fresh, 'first.txt')).toMatchObject({
    before: null,
    after: 'first\n',
    textDiff: true,
  });
});
