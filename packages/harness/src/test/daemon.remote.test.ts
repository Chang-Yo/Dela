// 专用 Linux 回环环境，SSH 两端均使用临时密钥。真正执行的是干净目录里的安装包。
import {
  existsSync,
  readlinkSync,
  mkdirSync,
  readdirSync,
  unlinkSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { textRevision, writeLocalText } from '@dela-agent/platform/data/text';
import { expect, it, vi } from 'vitest';
import { connectRemoteHarness, remoteIndex } from '@dela-agent/platform/remote/harness';
import { runEventSchema } from '@dela-agent/platform/protocol/agent';
import { prepareRemoteHarness, type RemoteMetric } from '@dela-agent/platform/remote/install';
import { notes, prompts, startHarnessModel } from '../node/harness-model';

it('SSH 订阅者离开后仍执行，重连看到同一份状态和结果，本机只写索引', async () => {
  const root = process.env.DELA_HARNESS_INSTALL!;
  const ssh = process.env.DELA_HARNESS_TEST_SSH!;
  const project = join(root, 'project');
  const indexDirectory = join(root, 'local');
  const archive = join(import.meta.dirname, '../../../../.build/remote-harness/runtime.tgz');
  const file = join(project, 'notes.md');
  mkdirSync(project);
  writeFileSync(file, notes[0]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const model = await startHarnessModel(() => gate);
  const metrics: RemoteMetric[] = [];
  let data = '';
  const events: string[] = [];
  const statuses: string[] = [];
  const clients = new Set<Awaited<ReturnType<typeof connectRemoteHarness>>>();
  async function connect(bundle = archive) {
    const result = await prepareRemoteHarness({
      target: { host: '127.0.0.1', port: 38459, keyPath: join(ssh, 'test') },
      knownHosts: join(ssh, 'known_hosts'),
      project,
      archive: bundle,
      record: (metric) => metrics.push(metric),
      indexDirectory,
      onEvent(channel, payload) {
        events.push(channel);
        if (channel === 'agent:run-event') statuses.push(runEventSchema.parse(payload).status);
      },
    });
    data = result.data;
    const client = result.client;
    clients.add(client);
    return client;
  }
  try {
    // 消费独立构建的浏览器包，运行中的服务和 Node 安装包均不依赖编辑器。
    const { createDocumentDrafts } = await import(
      pathToFileURL(join(import.meta.dirname, '../../../editor/dist/index.js')).href
    );
    let resumeSave!: () => void;
    const allowSave = new Promise<void>((resolve) => {
      resumeSave = resolve;
    });
    const drafts = createDocumentDrafts({
      read: async () => {
        const text = readFileSync(file, 'utf8');
        return { title: 'notes.md', format: 'markdown', text, revision: textRevision(text) };
      },
      saveNote: async ({ text, revision }: { text: string; revision: string }) => {
        await allowSave;
        return writeLocalText(file, text, revision);
      },
    });
    const editor = drafts.getState();
    await editor.load(file);
    editor.edit(file, '学生的未保存草稿');
    const first = await connect();
    expect(first.configured).toBe(false);
    const noModel = await first.create();
    const input = { text: prompts.edit, attachments: [], context: [], comments: [] };
    await expect(first.ask(noModel.sessionId!, input)).rejects.toThrow('服务器未配置可用模型');
    expect(model.requests).toHaveLength(0);
    const config = join(data, 'home/.dela');
    mkdirSync(config, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(config, 'config.json'),
      JSON.stringify({
        providers: {
          demo: {
            name: 'Test',
            baseUrl: model.baseUrl,
            apiKey: 'local-only',
            models: { 'mock-model': {} },
          },
        },
      }),
    );
    const changed = join(root, 'incompatible.tgz');
    writeFileSync(changed, 'bad upgrade');
    await expect(connect(changed)).rejects.toThrow('旧版本');
    const pid = readFileSync(join(data, 'agent.pid'), 'utf8');
    const chat = await first.open(noModel.sessionId!);
    const id = chat.sessionId!;
    expect(chat.cwd).toBe(project);
    const index = join(indexDirectory, first.projectId, id + '.json');
    const requestId = randomUUID();
    const lostReply = expect(first.ask(id, input, requestId)).rejects.toThrow('断开');
    await vi.waitFor(() => expect(model.requests).toHaveLength(1), { timeout: 10000 });
    await vi.waitFor(() => expect(statuses).toContain('running'));
    await first.close();
    await lostReply;
    const other = await connect();
    const live = await other.open(id);
    expect(live.running).toBe(true);
    expect(live.runId).toBeTruthy();
    expect(await other.status(requestId)).toMatchObject({ status: 'running', runId: live.runId });
    expect((await other.ask(id, input, requestId)).runId).toBe(live.runId);
    await expect(other.ask(id, { ...input, text: 'different' }, requestId)).rejects.toThrow(
      '其他内容',
    );
    expect(live.messages.some((message) => message.content.includes(prompts.edit))).toBe(true);
    await other.close();
    expect(JSON.parse(readFileSync(index, 'utf8')).status).toBe('running');
    await expect(other.open(id)).rejects.toThrow('重新连接');
    release();
    await vi.waitFor(() => expect(readFileSync(file, 'utf8')).toBe(notes[1]), {
      timeout: 15000,
    });
    resumeSave();
    expect(await editor.save(file)).toBe(false);
    expect(drafts.getState().drafts[file]).toMatchObject({
      text: '学生的未保存草稿',
      error: expect.stringContaining('外部修改'),
    });
    expect((await editor.readVersion(file)).text).toBe(notes[1]);
    const last = await connect();
    await vi.waitFor(
      async () => {
        const result = await last.open(id);
        expect(result.running).toBe(false);
        expect(result.messages.at(-1)?.content).toContain(notes[1]);
      },
      { timeout: 10000 },
    );
    const completed = (await last.open(id)).messages;
    expect(completed.some((message) => message.toolResults?.length)).toBe(true);
    expect((await last.list()).map((session) => session.id)).toEqual([id]);
    expect(model.requests).toHaveLength(4);
    expect(readdirSync(indexDirectory, { recursive: true }).sort()).toEqual(
      [first.projectId, join(first.projectId, id + '.json'), 'project-id', 'node-id'].sort(),
    );
    expect(readFileSync(join(indexDirectory, 'node-id'), 'utf8')).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(indexDirectory, 'project-id'), 'utf8')).toBe(first.projectId);
    expect(readFileSync(join(data, 'agent.pid'), 'utf8')).toBe(pid);
    expect(metrics.map((m) => m.stage)).toEqual(
      expect.arrayContaining(['install', 'upgrade', 'reuse', 'start', 'reconnect']),
    );
    expect(JSON.stringify(metrics)).not.toContain('local-only');
    expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual({
      projectId: last.projectId,
      sessionId: id,
      status: 'completed',
      observedAt: expect.any(Number),
    });
    events.length = 0;
    const slow = last.ask(id, { ...input, text: prompts.slow });
    await vi.waitFor(() => expect(events).toContain('agent:session-stream'), { timeout: 5000 });
    await expect(last.cancel(id, live.runId!)).rejects.toThrow('未停止其他任务');
    const second = await last.open(id);
    expect(second.running).toBe(true);
    await last.cancel(id, second.runId!);
    expect((await slow).running).toBe(false);
    expect(statuses).toContain('stopped');
    events.length = 0;
    const interruptedId = randomUUID();
    const crash = expect(
      last.ask(id, { ...input, text: prompts.slow }, interruptedId),
    ).rejects.toThrow('断开');
    await vi.waitFor(() => expect(events).toContain('agent:session-stream'), { timeout: 5000 });
    if (
      !readlinkSync('/proc/' + Number(pid) + '/exe').startsWith(join(data, '../../versions') + '/')
    )
      throw new Error('并非临时测试进程');
    process.kill(Number(pid), 'SIGKILL');
    await crash;
    const restarted = await connect();
    expect(await restarted.status(interruptedId)).toMatchObject({ status: 'interrupted' });
    const reopened = await restarted.open(id);
    expect(reopened.remote?.receipt?.status).toBe('interrupted');
    expect(reopened.messages.slice(0, completed.length)).toEqual(completed);
    const beforeReplay = model.requests.length;
    expect((await restarted.ask(id, input, requestId)).running).toBe(false);
    expect(model.requests).toHaveLength(beforeReplay);
    const held = expect(restarted.ask(id, { ...input, text: prompts.command })).rejects.toThrow(
      '断开',
    );
    await vi.waitFor(() => expect(statuses).toContain('waiting_input'), { timeout: 8000 });
    await restarted.close();
    await held;
    const resumed = await connect();
    const waiting = await resumed.open(id);
    const approval = waiting.remote?.approval;
    expect(approval?.command).toContain('approved.txt');
    expect(waiting.remote?.receipt?.status).toBe('waiting_input');
    expect(existsSync(join(project, 'approved.txt'))).toBe(false);
    await expect(resumed.decide(id, live.runId!, approval!.id, true)).rejects.toThrow('失效');
    await resumed.decide(id, waiting.runId!, approval!.id, false);
    await vi.waitFor(async () => expect((await resumed.open(id)).running).toBe(false), {
      timeout: 5000,
    });
    expect(existsSync(join(project, 'approved.txt'))).toBe(false);
    const allowed = resumed.ask(id, { ...input, text: prompts.command });
    await vi.waitFor(async () => expect((await resumed.open(id)).remote?.approval).toBeDefined(), {
      timeout: 5000,
    });
    const confirm = await resumed.open(id);
    await resumed.decide(id, confirm.runId!, confirm.remote!.approval!.id, true);
    await allowed;
    expect(readFileSync(join(project, 'approved.txt'), 'utf8')).toBe('approved');
    expect(await remoteIndex(indexDirectory)).toEqual([
      {
        sessionId: id,
        projectId: resumed.projectId,
        status: 'completed',
        observedAt: expect.any(Number),
      },
    ]);
    expect(JSON.stringify(await remoteIndex(indexDirectory))).not.toContain('approved.txt');
    // 即使机器上的目录名相同，本机记录的编号不同也不能继续使用该会话。
    writeFileSync(join(indexDirectory, 'project-id'), randomUUID());
    await expect(connect()).rejects.toThrow('身份不符');
    expect((await resumed.open(id)).sessionId).toBe(id);
    expect(metrics.at(-1)?.error).toBe('identity');
    const localNode = join(indexDirectory, 'node-id');
    const node = readFileSync(localNode, 'utf8');
    writeFileSync(localNode, '0'.repeat(64));
    await expect(connect()).rejects.toThrow('节点或账号');
    writeFileSync(localNode, node);

    // 共享主目录需要指定节点本地存储，临时内存盘也不能用来持久化会话。
    const override = join(ssh, 'home/.dela-agent-root');
    writeFileSync(override, '/dev/shm', { flag: 'wx' });
    try {
      await expect(connect()).rejects.toThrow('节点本地磁盘');
    } finally {
      unlinkSync(override);
    }

    const beforeUpgrade = await resumed.open(id);
    await resumed.close();
    const currentPid = Number(readFileSync(join(data, 'agent.pid'), 'utf8'));
    const versions = join(data, '../../versions');
    expect(readlinkSync('/proc/' + currentPid + '/exe').startsWith(versions + '/')).toBe(true);
    process.kill(currentPid, 'SIGTERM');
    await vi.waitFor(() => expect(existsSync(join(data, 'agent.sock'))).toBe(false), {
      timeout: 5000,
    });
    const marker = join(data, 'node-id');
    writeFileSync(marker, 'f'.repeat(64));
    await expect(connect()).rejects.toThrow('已绑定其他节点');
    writeFileSync(marker, node);

    // 模拟已停机的旧版。错误的项目绑定导致新版无法就绪，原库和用户配置必须可以重开。
    const build = join(data, 'build');
    const releaseId = readFileSync(build, 'utf8');
    writeFileSync(build, 'old-release');
    const original = readFileSync(join(data, 'dela.db'));
    const settings = readFileSync(join(config, 'config.json'));
    await expect(connect()).rejects.toThrow('已恢复升级前数据');
    expect(readFileSync(build, 'utf8')).toBe('old-release');
    expect(readFileSync(join(data, 'dela.db')).equals(original)).toBe(true);
    expect(readFileSync(join(config, 'config.json')).equals(settings)).toBe(true);
    writeFileSync(join(indexDirectory, 'project-id'), first.projectId);
    const upgraded = await connect();
    expect(readFileSync(build, 'utf8')).toBe(releaseId);
    expect((await upgraded.open(id)).messages).toEqual(beforeUpgrade.messages);
    expect((await upgraded.open(id)).messages.length).toBeGreaterThan(0);
    expect(await upgraded.status(requestId)).toMatchObject({ status: 'completed' });
    const backups = join(data, '../../backups');
    expect(
      readdirSync(backups).some((dir) => existsSync(join(backups, dir, 'previous/dela.db'))),
    ).toBe(true);
  } finally {
    release();
    for (const client of clients) await client.close();
    if (data && existsSync(join(data, 'agent.pid'))) {
      const pid = Number(readFileSync(join(data, 'agent.pid'), 'utf8'));
      if (
        existsSync('/proc/' + pid + '/exe') &&
        readlinkSync('/proc/' + pid + '/exe').startsWith(join(data, '../../versions') + '/')
      )
        process.kill(pid, 'SIGTERM');
      await vi.waitFor(() => expect(existsSync(join(data, 'agent.sock'))).toBe(false), {
        timeout: 5000,
      });
    }
    await model.close();
  }
}, 240000);
