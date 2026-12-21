// 项目工具栏专用。每次操作用完即断开，任务和最近的会话由远端持有。
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { hostPorts } from '@dela/platform/ports';
import { runEventSchema } from '@dela/platform/protocol/agent';
import { prepareRemoteHarness } from '@dela/platform/remote/install';
import type { RemoteAgentRequest, RemoteAgentState } from '../contract';
import { remoteTargetOf } from './actions';

export async function remoteAgent({
  projectId,
  action,
}: RemoteAgentRequest): Promise<RemoteAgentState> {
  const { target, root } = remoteTargetOf(projectId);
  const { paths } = hostPorts();
  const diagnostics = join(paths.home(), '.dela', 'diagnostics');
  let started!: (session: string) => void;
  const running = new Promise<string>((resolve) => {
    started = resolve;
  });
  let created: string | undefined;
  const { client, reused, data } = await prepareRemoteHarness({
    target,
    project: root,
    archive: join(paths.bundled('remote-harness'), 'runtime.tgz'),
    indexDirectory: join(paths.userData(), 'remote-index', projectId),
    record(metric) {
      try {
        mkdirSync(diagnostics, { recursive: true, mode: 0o700 });
        appendFileSync(
          join(diagnostics, 'remote.jsonl'),
          JSON.stringify({ time: Date.now(), ...metric }) + '\n',
          { mode: 0o600 },
        );
      } catch {
        // 诊断目录不可写时，仍须向用户返回任务的真实结果。
      }
    },
    onEvent(channel, payload) {
      if (channel !== 'agent:run-event') return;
      const event = runEventSchema.parse(payload);
      if (event.status === 'running' && event.sessionId === created) started(event.sessionId);
    },
  });
  try {
    const config = data + '/home/.dela/config.json';
    if (action.kind === 'start') {
      if (!client.configured) throw new Error('请先在服务器配置模型，再连接项目');
      const session = await client.create();
      if (!session.sessionId || !session.configured || session.modelUnavailable)
        throw new Error('服务器没有可用模型');
      created = session.sessionId;
      // 看到运行事件就可以断开，即使任务比事件更快或启动失败，也不会重复发送。
      await Promise.race([
        running,
        client.ask(created, { text: action.text, attachments: [], context: [], comments: [] }),
      ]);
    }
    if (action.kind === 'stop') await client.cancel(action.sessionId);
    const sessions = await client.list();
    const id =
      action.kind === 'stop' || action.kind === 'open'
        ? action.sessionId
        : (created ?? sessions[0]?.id);
    const chat = id ? await client.open(id) : null;
    const reply = chat?.messages.findLast((message) => message.role === 'assistant')?.content ?? '';
    return {
      configured: client.configured,
      reused,
      config,
      sessions,
      current: chat && id ? { id, running: Boolean(chat.running), reply } : null,
    };
  } finally {
    await client.close();
  }
}
