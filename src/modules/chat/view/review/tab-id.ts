import { create } from 'zustand';
import type { TabId } from '../../../../core/protocol/workbench';
// review:{sessionId}:{turnId}（可选 :{path}）：冻结轮次的多文件审阅；
// review:{sessionId}:uncommitted：未提交改动多文件审阅。
// UUID 定长、路径段可含冒号（Windows 盘符），只能按位置截取才能无损往返。

export type ReviewTabTarget =
  | { kind: 'turn'; sessionId: string; turnId: string; path?: string }
  | { kind: 'uncommitted'; sessionId: string };

const TURN_PAYLOAD = /^([0-9a-f-]{36}):([0-9a-f-]{36})(?::(.+))?$/;
// uncommitted 不是合法 UUID，与轮次变体天然无歧义。
const UNCOMMITTED_PAYLOAD = /^([0-9a-f-]{36}):uncommitted$/;

export function reviewTabId(target: ReviewTabTarget): TabId {
  if (target.kind === 'uncommitted') return `review:${target.sessionId}:uncommitted`;
  return target.path
    ? `review:${target.sessionId}:${target.turnId}:${target.path}`
    : `review:${target.sessionId}:${target.turnId}`;
}

export function parseReviewTabId(tabId: string): ReviewTabTarget | null {
  if (!tabId.startsWith('review:')) return null;
  const payload = tabId.slice('review:'.length);
  const turn = TURN_PAYLOAD.exec(payload);
  if (turn) {
    return {
      kind: 'turn',
      sessionId: turn[1]!,
      turnId: turn[2]!,
      ...(turn[3] ? { path: turn[3] } : {}),
    };
  }
  const uncommitted = UNCOMMITTED_PAYLOAD.exec(payload);
  return uncommitted ? { kind: 'uncommitted', sessionId: uncommitted[1]! } : null;
}

/** 标签栏标题：同一轮次共用一个多文件审阅标签，按路径打开旧标签时仍显示文件名。 */
export function reviewTabTitle(tabId: TabId): string {
  const target = parseReviewTabId(tabId);
  if (!target) return '改动审阅';
  if (target.kind === 'uncommitted') return '工作区改动';
  if (!target.path) return '本轮改动';
  const cut = Math.max(target.path.lastIndexOf('/'), target.path.lastIndexOf('\\'));
  return cut >= 0 ? target.path.slice(cut + 1) : target.path;
}

export interface ReviewFocusTarget {
  path: string;
  seq: number;
}

interface ReviewFocusState {
  byTurn: Record<string, ReviewFocusTarget>;
  nextSeq: number;
  focus: (sessionId: string, turnId: string, path: string) => void;
  clear: () => void;
}

const turnKey = (sessionId: string, turnId: string) => `${sessionId}:${turnId}`;

/** 同一轮次点击不同文件的「审阅」时复用同一标签，通过焦点信号展开并滚动到目标文件。 */
export const useReviewFocusStore = create<ReviewFocusState>((set) => ({
  byTurn: {},
  nextSeq: 1,
  focus: (sessionId, turnId, path) =>
    set((state) => ({
      byTurn: { ...state.byTurn, [turnKey(sessionId, turnId)]: { path, seq: state.nextSeq } },
      nextSeq: state.nextSeq + 1,
    })),
  clear: () => set({ byTurn: {}, nextSeq: 1 }),
}));

export function focusReviewFile(sessionId: string, turnId: string, path: string) {
  useReviewFocusStore.getState().focus(sessionId, turnId, path);
}

export function useTurnReviewFocus(sessionId: string, turnId: string): ReviewFocusTarget | null {
  return useReviewFocusStore((state) => state.byTurn[turnKey(sessionId, turnId)] ?? null);
}
