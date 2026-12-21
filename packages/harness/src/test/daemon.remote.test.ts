// 专用 Linux 回环环境，SSH 两端均使用临时密钥。真正执行的是干净目录里的安装包。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { connectRemoteHarness } from '@dela/platform/remote/harness';
import { runEventSchema } from '@dela/platform/protocol/agent';
import { shellQuote } from '@dela/platform/remote/transport';
import { notes, prompts, startHarnessModel } from '../node/harness-model';

it('SSH 订阅者离开后仍执行，重连看到同一份状态和结果，本机只写索引', async () => {
  const root = process.env.DELA_HARNESS_INSTALL!;
  const ssh = process.env.DELA_HARNESS_TEST_SSH!;
  const project = join(root, 'project');
  const data = join(root, 'private');
  const indexDirectory = join(root, 'local');
  const config = join(data, 'home/.dela');
  const executable = join(root, 'attach');
  const cli = join(root, 'node_modules/@dela/harness/dist/cli.cjs');
  mkdirSync(project);
  mkdirSync(config, { recursive: true, mode: 0o700 });
  writeFileSync(join(project, 'note.txt'), notes[0]);
  writeFileSync(
    executable,
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(cli)} "$@"\n`,
    { mode: 0o700 },
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const model = await startHarnessModel(() => gate);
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
  const daemon = spawn(process.execPath, [cli, 'serve', '--data', data, '--project', project], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(daemon, 'exit');
  const events: string[] = [];
  const statuses: string[] = [];
  const clients = new Set<Awaited<ReturnType<typeof connectRemoteHarness>>>();
  async function connect() {
    const client = await connectRemoteHarness({
      target: { host: '127.0.0.1', port: 38459, keyPath: join(ssh, 'test') },
      knownHosts: join(ssh, 'known_hosts'),
      executable,
      data,
      indexDirectory,
      onEvent(channel, payload) {
        events.push(channel);
        if (channel === 'agent:run-event') statuses.push(runEventSchema.parse(payload).status);
      },
    });
    clients.add(client);
    return client;
  }
  try {
    await Promise.race([
      once(daemon.stdout, 'data'),
      exit.then(() => {
        throw new Error('服务启动失败');
      }),
    ]);
    const first = await connect();
    const chat = await first.create();
    const id = chat.sessionId!;
    expect(chat.cwd).toBe(project);
    const index = join(indexDirectory, first.projectId, id + '.json');
    const input = { text: prompts.edit, attachments: [], context: [], comments: [] };
    const lostReply = expect(first.ask(id, input)).rejects.toThrow('断开');
    await vi.waitFor(() => expect(model.requests).toHaveLength(1), { timeout: 10000 });
    await vi.waitFor(() => expect(statuses).toContain('running'));
    await first.close();
    await lostReply;
    const other = await connect();
    const live = await other.open(id);
    expect(live.running).toBe(true);
    expect(live.messages.some((message) => message.content.includes(prompts.edit))).toBe(true);
    await other.close();
    expect(JSON.parse(readFileSync(index, 'utf8')).status).toBe('running');
    await expect(other.open(id)).rejects.toThrow('重新连接');
    release();
    await vi.waitFor(() => expect(readFileSync(join(project, 'note.txt'), 'utf8')).toBe(notes[1]), {
      timeout: 15000,
    });
    const last = await connect();
    await vi.waitFor(
      async () => {
        const result = await last.open(id);
        expect(result.running).toBe(false);
        expect(result.messages.at(-1)?.content).toContain(notes[1]);
      },
      { timeout: 10000 },
    );
    expect((await last.list()).map((session) => session.id)).toEqual([id]);
    expect(model.requests).toHaveLength(4);
    expect(readdirSync(indexDirectory, { recursive: true })).toHaveLength(2);
    expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual({
      projectId: last.projectId,
      sessionId: id,
      status: 'idle',
      observedAt: expect.any(Number),
    });
    events.length = 0;
    const slow = last.ask(id, { ...input, text: prompts.slow });
    await vi.waitFor(() => expect(events).toContain('agent:session-stream'), { timeout: 5000 });
    await last.cancel(id);
    expect((await slow).running).toBe(false);
    expect(statuses).toContain('stopped');
  } finally {
    release();
    for (const client of clients) await client.close();
    daemon.kill();
    await exit;
    await model.close();
  }
}, 60000);
