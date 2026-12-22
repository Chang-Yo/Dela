// 终端会话在渲染端的唯一副本：输出累积成回放缓冲，标签只订阅标题与退出状态，逐块输出不刷新界面。
import { create } from 'zustand';
import type { TerminalEvent, TerminalSession } from '../contract';
import { onTerminalEvent, terminalClient } from './client';

const BUFFER_LIMIT = 1024 * 1024;

type TerminalMeta = Pick<TerminalSession, 'id' | 'title' | 'exitCode'>;
type Output = Pick<TerminalSession, 'buffer' | 'sequence'>;

interface TerminalStore {
  /** 终端 id 全局唯一，每个标签只读自己那一个进程。 */
  sessions: Record<string, TerminalMeta>;
  output: Record<string, Output>;
  /** 读取清单或创建会话期间先到的事件：快照装入后按序号补上。 */
  pending: TerminalEvent[];
  /** 在途的读取（`list:<项目>`）与创建（会话 id），决定未知会话的事件要不要先留着。 */
  inFlight: string[];
  load: (projectId: string) => Promise<TerminalSession[]>;
  create: (projectId: string, id: string) => Promise<void>;
  close: (id: string) => Promise<void>;
}

function applyEvent(session: TerminalSession, event: TerminalEvent): TerminalSession {
  if (event.sequence <= session.sequence) return session;
  return event.type === 'data'
    ? {
        ...session,
        sequence: event.sequence,
        buffer: (session.buffer + event.data).slice(-BUFFER_LIMIT),
      }
    : { ...session, sequence: event.sequence, exitCode: event.exitCode };
}

const metaOf = ({ id, title, exitCode }: TerminalSession): TerminalMeta => ({
  id,
  title,
  exitCode,
});
const outputOf = ({ buffer, sequence }: TerminalSession): Output => ({ buffer, sequence });

export const useTerminalStore = create<TerminalStore>((set) => {
  const hold = (token: string) => set((state) => ({ inFlight: [...state.inFlight, token] }));
  const release = (token: string) =>
    set((state) => {
      const inFlight = state.inFlight.filter((item) => item !== token);
      return {
        inFlight,
        pending: state.pending.filter(
          (event) => inFlight.includes(`list:${event.projectId}`) || inFlight.includes(event.id),
        ),
      };
    });
  const takePending = (pending: TerminalEvent[], items: TerminalSession[]) =>
    items.map((item) => pending.filter((event) => event.id === item.id).reduce(applyEvent, item));
  /** 清单与创建结果都按 id 合并；其他标签的终端可能正在并行创建，不能按项目整体替换。 */
  const install = (items: TerminalSession[]) =>
    set((state) => {
      const merged = takePending(state.pending, items);
      const installed = new Set(items.map((item) => item.id));
      const sessions = { ...state.sessions };
      const output = { ...state.output };
      for (const session of merged) {
        // 清单快照可能落后于已经收到的事件，序号更新的状态不倒退。
        const current = state.output[session.id];
        if (current && current.sequence > session.sequence) continue;
        sessions[session.id] = metaOf(session);
        output[session.id] = outputOf(session);
      }
      return {
        sessions,
        output,
        pending: state.pending.filter((event) => !installed.has(event.id)),
      };
    });

  return {
    sessions: {},
    output: {},
    pending: [],
    inFlight: [],

    async load(projectId) {
      const token = `list:${projectId}`;
      hold(token);
      try {
        const items = await terminalClient.list(projectId);
        install(items);
        return items;
      } finally {
        release(token);
      }
    },

    async create(projectId, id) {
      hold(id);
      try {
        const item = await terminalClient.create({ projectId, id });
        install([item]);
      } finally {
        release(id);
      }
    },

    async close(id) {
      try {
        await terminalClient.close(id);
      } finally {
        set((state) => {
          const sessions = { ...state.sessions };
          const output = { ...state.output };
          delete sessions[id];
          delete output[id];
          return { sessions, output };
        });
      }
    },
  };
});

onTerminalEvent('event', (event) => {
  const { output, sessions, pending, inFlight } = useTerminalStore.getState();
  const known = output[event.id];
  if (!known) {
    if (inFlight.includes(`list:${event.projectId}`) || inFlight.includes(event.id))
      useTerminalStore.setState({ pending: [...pending, event] });
    return;
  }
  if (event.sequence <= known.sequence) return;
  if (event.type === 'data') {
    useTerminalStore.setState({
      output: {
        ...output,
        [event.id]: {
          buffer: (known.buffer + event.data).slice(-BUFFER_LIMIT),
          sequence: event.sequence,
        },
      },
    });
    return;
  }
  const meta = sessions[event.id];
  if (!meta) return;
  useTerminalStore.setState({
    output: { ...output, [event.id]: { ...known, sequence: event.sequence } },
    sessions: { ...sessions, [event.id]: { ...meta, exitCode: event.exitCode } },
  });
});
