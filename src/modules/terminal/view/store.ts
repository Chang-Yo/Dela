// 终端会话在渲染端的唯一副本：回放缓冲存分片队列，不经 Zustand 触发逐块重渲染。
import { create } from 'zustand';
import type { TerminalEvent, TerminalSession } from '../contract';
import { onTerminalEvent, terminalClient } from './client';

const BUFFER_LIMIT = 1024 * 1024;

type TerminalMeta = Pick<TerminalSession, 'id' | 'title' | 'exitCode'>;

interface OutputRing {
  chunks: string[];
  head: number;
  length: number;
  sequence: number;
}

const outputRings = new Map<string, OutputRing>();

function pushChunk(ring: OutputRing, chunk: string) {
  if (!chunk) return;
  if (chunk.length >= BUFFER_LIMIT) {
    ring.chunks = [chunk.slice(-BUFFER_LIMIT)];
    ring.head = 0;
    ring.length = ring.chunks[0]!.length;
    return;
  }
  ring.chunks.push(chunk);
  ring.length += chunk.length;
  while (ring.length > BUFFER_LIMIT && ring.head < ring.chunks.length) {
    const first = ring.chunks[ring.head]!;
    const excess = ring.length - BUFFER_LIMIT;
    if (first.length <= excess) {
      ring.length -= first.length;
      ring.head += 1;
    } else {
      ring.chunks[ring.head] = first.slice(excess);
      ring.length -= excess;
    }
  }
  if (ring.head > 64 && ring.head * 2 >= ring.chunks.length) {
    ring.chunks = ring.chunks.slice(ring.head);
    ring.head = 0;
  }
}

export function readTerminalOutput(id: string): { buffer: string; sequence: number } | null {
  const ring = outputRings.get(id);
  if (!ring) return null;
  if (ring.head > 0) {
    ring.chunks = ring.chunks.slice(ring.head);
    ring.head = 0;
  }
  return { buffer: ring.chunks.join(''), sequence: ring.sequence };
}

interface TerminalStore {
  /** 终端 id 全局唯一，每个标签只读自己那一个进程。 */
  sessions: Record<string, TerminalMeta>;
  /** 仅标记已载入缓冲的终端 id，避免逐块输出触发 Zustand 全量复制与订阅重算。 */
  ready: Record<string, true>;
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
      const ready = { ...state.ready };
      for (const session of merged) {
        // 清单快照可能落后于已经收到的事件，序号更新的状态不倒退。
        const current = outputRings.get(session.id);
        if (current && current.sequence > session.sequence) continue;
        sessions[session.id] = metaOf(session);
        outputRings.set(session.id, {
          chunks: session.buffer ? [session.buffer] : [],
          head: 0,
          length: session.buffer.length,
          sequence: session.sequence,
        });
        ready[session.id] = true;
      }
      return {
        sessions,
        ready,
        pending: state.pending.filter((event) => !installed.has(event.id)),
      };
    });

  return {
    sessions: {},
    ready: {},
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
        outputRings.delete(id);
        set((state) => {
          const sessions = { ...state.sessions };
          const ready = { ...state.ready };
          delete sessions[id];
          delete ready[id];
          return { sessions, ready };
        });
      }
    },
  };
});

onTerminalEvent('event', (event) => {
  const known = outputRings.get(event.id);
  if (!known) {
    const { pending, inFlight } = useTerminalStore.getState();
    if (inFlight.includes(`list:${event.projectId}`) || inFlight.includes(event.id))
      useTerminalStore.setState({ pending: [...pending, event] });
    return;
  }
  if (event.sequence <= known.sequence) return;
  known.sequence = event.sequence;
  if (event.type === 'data') {
    pushChunk(known, event.data);
    return;
  }
  const { sessions } = useTerminalStore.getState();
  const meta = sessions[event.id];
  if (!meta) return;
  useTerminalStore.setState({
    sessions: { ...sessions, [event.id]: { ...meta, exitCode: event.exitCode } },
  });
});
