// 真实进程，父会话的通知投递换成记录。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

const root = mkdtempSync(join(tmpdir(), 'dela-tasks-'));
const delivered: { parentId: string; notice: TaskNotice }[] = [];
vi.mock('electron', () => ({
  app: { getPath: () => root, isPackaged: false, getAppPath: () => root },
}));
vi.mock('node-pty', () => ({ spawn: vi.fn() }));

import { testBash } from '../../test/bash';
import { hostPorts } from '../../ports';
import {
  backgroundTools,
  stopSessionTasks,
  stopTask,
  type TaskNotice,
  type TaskParent,
} from '../tasks';

const parent = (parentId: string): TaskParent => ({
  id: parentId,
  publish: () => {},
  deliver: async (notice) => {
    delivered.push({ parentId, notice });
  },
});

const shell = testBash();
let tools: ToolDefinition[];
const tool = (name: string) => tools.find((item) => item.name === name)!;
const textOf = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((block) => block.text ?? '').join('');
const call = async (name: string, params: object) =>
  textOf(
    await tool(name).execute('call', params as never, undefined, undefined, undefined as never),
  );
const start = async (command: string, timeout?: number) =>
  /taskId: ([\w-]+)/.exec(await call('bash', { command, background: true, timeout }))![1]!;
const noticeOf = async (taskId: string) => {
  await vi.waitFor(
    () => expect(delivered.some(({ notice }) => notice.details.taskId === taskId)).toBe(true),
    { timeout: 10_000 },
  );
  return delivered.find(({ notice }) => notice.details.taskId === taskId)!;
};

beforeEach(async () => {
  delivered.length = 0;
  tools = await backgroundTools(parent('parent'), root, shell, undefined, null);
});

afterAll(() => {
  stopSessionTasks('parent');
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  });
});

it('不带 background 时就是内置 bash；带上时立即返回，结束后投递带输出末尾的通知', async () => {
  expect(await call('bash', { command: 'echo 前台' })).toContain('前台');
  const taskId = await start('sleep 0.2; echo 后台完成');
  expect(delivered).toHaveLength(0);
  const { parentId, notice } = await noticeOf(taskId);
  expect(parentId).toBe('parent');
  expect(notice.details).toMatchObject({
    kind: 'bash',
    status: 'completed',
    label: 'sleep 0.2; echo 后台完成',
  });
  expect(notice.text).toContain('后台完成');
});

it('同一会话的前台和后台命令按启动时的设置取代理', async () => {
  const proxy = vi.spyOn(hostPorts().network, 'proxyEnv');
  const command = 'echo "$HTTP_PROXY|$http_proxy"';
  try {
    proxy.mockResolvedValue({ HTTP_PROXY: 'http://one', http_proxy: 'http://one' });
    expect(await call('bash', { command })).toContain('http://one|http://one');
    proxy.mockResolvedValue({ HTTP_PROXY: 'http://two', http_proxy: 'http://two' });
    expect((await noticeOf(await start(command))).notice.text).toContain('http://two|http://two');
    proxy.mockResolvedValue({});
    expect((await call('bash', { command })).trim()).toBe('|');
  } finally {
    proxy.mockRestore();
  }
});

it('后台命令保留环境前缀和超过 Windows Git Bash 参数长度限制的脚本', async () => {
  tools = await backgroundTools(
    parent('parent'),
    root,
    shell,
    'export DELA_TEST_PREFIX=前缀',
    null,
  );
  const taskId = await start(
    `payload='${'x'.repeat(12_000)}'\necho "$DELA_TEST_PREFIX \${#payload}"`,
  );
  const { notice } = await noticeOf(taskId);
  expect(notice.details.status).toBe('completed');
  expect(notice.text).toContain('前缀 12000');
});

it('后台命令超时记为失败，通知里保留超时秒数', async () => {
  const taskId = await start('sleep 3', 1);
  const { notice } = await noticeOf(taskId);
  expect(notice.details.status).toBe('failed');
  expect(notice.text).toContain('Timed out after 1 second');
});

it('退出码非零记为失败，通知里带退出码', async () => {
  const taskId = await start('echo 出错了; exit 3');
  const { notice } = await noticeOf(taskId);
  expect(notice.details).toMatchObject({ status: 'failed', exitCode: 3 });
  expect(notice.text).toContain('exit code 3');
  expect(notice.text).toContain('出错了');
});

it('长输出完整写进日志：通知只带末尾几行，task_output 按 offset 分段读', async () => {
  const taskId = await start('seq 1 100000');
  const { notice } = await noticeOf(taskId);
  expect(notice.text).toContain('\n100000\n');
  expect(notice.text).not.toContain('\n99900\n');

  const tail = await call('task_output', { taskId });
  const size = Number(/nextOffset: (\d+)/.exec(tail)?.[1]);
  expect(size).toBeGreaterThan(500_000);
  expect(tail).toContain('100000');

  const head = await call('task_output', { taskId, offset: 0 });
  expect(head).toContain('\n1\n2\n3\n');
  expect(await call('task_output', { taskId, offset: size })).toContain('(No output.)');
});

it('task_stop 连同子进程一起结束，记为停止并照常投递', async () => {
  // 后台子进程活下来的话，1 秒后会写出标记文件。
  const marker = join(root, 'survived');
  const taskId = await start(`(sleep 1; echo > '${marker}') & sleep 30; wait`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await call('task_stop', { taskId });
  const { notice } = await noticeOf(taskId);
  expect(notice.details.status).toBe('stopped');
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(existsSync(marker)).toBe(false);
}, 15_000);

it('用户手动停止照常投递并在通知里注明；归档删除时结束任务且不投递', async () => {
  const manual = await start('sleep 30');
  stopTask(manual, 'user');
  const { notice } = await noticeOf(manual);
  expect(notice.text).toContain('The user stopped the task.');

  const silent = await start('sleep 30');
  stopSessionTasks('parent');
  await vi.waitFor(
    async () => expect(await call('task_output', { taskId: silent })).toContain('Stopped'),
    {
      timeout: 10_000,
    },
  );
  expect(delivered.some(({ notice }) => notice.details.taskId === silent)).toBe(false);
});

it('别的会话的任务查不到', async () => {
  const taskId = await start('echo 我的');
  const others = await backgroundTools(parent('other'), root, shell, undefined, null);
  for (const name of ['task_query', 'task_output', 'task_stop']) {
    await expect(
      others
        .find((item) => item.name === name)!
        .execute('call', { taskId } as never, undefined, undefined, undefined as never),
    ).rejects.toThrow('Background task not found');
  }
  const listed = await others
    .find((item) => item.name === 'task_query')!
    .execute('call', {} as never, undefined, undefined, undefined as never);
  expect(listed.structuredContent).toEqual([]);
  await noticeOf(taskId);
});

it('只创建工具时不解析 shell，真正跑后台 bash 才要求本机存在 bash', async () => {
  const missing = await backgroundTools(
    parent('no-shell'),
    root,
    join(root, 'missing-bash'),
    undefined,
    null,
  );
  await expect(
    missing
      .find((item) => item.name === 'bash')!
      .execute(
        'call',
        { command: 'echo 后台', background: true } as never,
        undefined,
        undefined,
        undefined as never,
      ),
  ).rejects.toThrow();
});
