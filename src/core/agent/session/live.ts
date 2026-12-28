// 打开着的 Pi 会话实例：会话运行层建立和销毁，快照、跨会话读取与旁问只读它们。
import { existsSync } from 'node:fs';
import type { AgentSession, SessionEntry } from '@earendil-works/pi-coding-agent';
import type { ChatAskInput } from '../../protocol/agent';
import type { TaskNotice } from '../tasks';
import { requirePiSync, row } from './store';
import type { createReplyStream } from './projection';

export interface Live {
  session: AgentSession;
  refreshContext: () => Promise<void>;
  cwd: string;
  providerId: string;
  sidechatStart?: string | null;
  run?: Run;
  unsubscribe: () => void;
  stale?: boolean;
  /** 最近一次压缩后 Pi 估计的上下文 token 数：模型还没回复、实际用量未知时代替它显示。 */
  compactedTokens?: number;
}

export interface Run {
  reply: ReturnType<typeof createReplyStream>;
  id: string;
  pendingTitle?: { text: string; fallback: string };
  cancelled?: boolean;
  finishing?: boolean;
  steers: { prompt: string; input: ChatAskInput }[];
  /** 插进本轮的后台任务通知：Pi 清空插队队列时会一并丢掉，轮末或撤回后补投没送达的。 */
  notices: TaskNotice[];
  /** 本轮的轮前目录快照，与模型请求并行拍摄；工具执行前等它完成，失败也会完成。 */
  captured?: Promise<void>;
  done: Promise<void>;
}

export const live = new Map<string, Live>();

export const sessionRunning = (id: string) => Boolean(live.get(id)?.run);

/** 旁问的文件包含主会话上下文，展示、导出和编辑只能访问起点之后的记录。 */
export function visibleBranch(branch: SessionEntry[], start?: string | null) {
  if (!start) return branch;
  const index = branch.findIndex((entry) => entry.id === start);
  if (index < 0) throw new Error('旁问记录缺少起点');
  return branch.slice(index + 1);
}

export function sessionBranch(id: string): { branch: SessionEntry[]; runningTurn?: string } {
  const entry = live.get(id);
  if (entry)
    return { branch: entry.session.sessionManager.getBranch(), runningTurn: entry.run?.id };
  const { file } = row(id);
  if (!file || !existsSync(file)) return { branch: [] };
  return { branch: requirePiSync().SessionManager.open(file).getBranch() };
}
