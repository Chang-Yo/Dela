import { create } from 'zustand';
import { z } from 'zod';
import {
  chatCommentSchema,
  chatImageSchema,
  type ChatImage,
  type ChatComment,
} from '../../../core/protocol/agent';
import { readLegacyChatImages } from '../../../core/protocol/chat-input';

/** 文件沿用旧草稿的路径映射，其他引用带上来源以区分同名候选。 */
const referenceSchema = z.object({
  key: z.string(),
  title: z.string(),
  kind: z.enum(['session', 'skill', 'mcp']).optional(),
});
export type ChatReference = z.infer<typeof referenceSchema>;

type ChatDraft = {
  prompt: string;
  images?: ChatImage[];
  comments?: ChatComment[];
  /** 按需查询的引用随草稿保留，实际发送的引用由正文决定。 */
  references?: ChatReference[];
};

const referencesSchema = z.array(referenceSchema);

export const emptyDraft: ChatDraft = { prompt: '', images: [] };

const STORAGE_KEY = 'dela.session.drafts';
const MAX_SESSIONS = 30;

export function registerChatAttachmentCheck(check: () => boolean): () => void {
  useChatDrafts.setState((state) => ({
    attachmentChecks: new Set(state.attachmentChecks).add(check),
  }));
  return () =>
    useChatDrafts.setState((state) => ({
      attachmentChecks: new Set([...state.attachmentChecks].filter((item) => item !== check)),
    }));
}

export function saveChatDrafts(): void {
  const { drafts, attachmentChecks } = useChatDrafts.getState();
  if (
    [...attachmentChecks].some((check) => check()) ||
    Object.values(drafts).some((draft) => draft.images?.length)
  ) {
    throw new Error('聊天中有尚未发送的附件或图片，请先发送或移除，再安装更新。');
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
}

function loadStored(): Record<string, ChatDraft> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const drafts: Record<string, ChatDraft> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      // 旧版临时旁问按 sidechat:主会话编号 暂存，新旁问与普通对话一样按自己的会话编号保存。
      if (
        !key.startsWith('sidechat:') &&
        value &&
        typeof value === 'object' &&
        'prompt' in value &&
        typeof value.prompt === 'string'
      ) {
        const comments =
          'comments' in value
            ? (chatCommentSchema.array().safeParse(value.comments).data ?? [])
            : [];
        const saved = 'images' in value ? chatImageSchema.array().safeParse(value.images) : null;
        const references =
          'references' in value ? referencesSchema.safeParse(value.references) : null;
        const { text, images } = saved?.success
          ? { text: value.prompt, images: saved.data }
          : readLegacyChatImages(value.prompt);
        drafts[key] = {
          prompt: text,
          ...(saved?.success || images.length ? { images } : {}),
          ...(comments.length ? { comments } : {}),
          ...(references?.success ? { references: references.data } : {}),
        };
      }
    }
    return drafts;
  } catch {
    return {};
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDrafts: Record<string, ChatDraft> | null = null;

function flushDrafts() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!pendingDrafts) return;
  const snapshot = pendingDrafts;
  pendingDrafts = null;
  store(snapshot);
}

function scheduleStore(drafts: Record<string, ChatDraft>) {
  pendingDrafts = drafts;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(flushDrafts, 400);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', flushDrafts);
  window.addEventListener('pagehide', flushDrafts);
}

function store(drafts: Record<string, ChatDraft>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // 存储不可用（如配额）时放弃持久化，会话内的内存草稿仍然工作。
  }
}

function prune(drafts: Record<string, ChatDraft>): Record<string, ChatDraft> {
  const keys = Object.keys(drafts);
  if (keys.length <= MAX_SESSIONS) return drafts;
  const kept = { ...drafts };
  for (const key of keys.slice(0, keys.length - MAX_SESSIONS)) delete kept[key];
  return kept;
}

export const useChatDrafts = create<{
  drafts: Record<string, ChatDraft>;
  /** 划词时目标编辑器可能还没挂载，由对应的输入框接收一次。 */
  focusSessionId: string | null;
  /** 各会话视图登记的「还有未发送附件」检查：安装更新前据此拦截。 */
  attachmentChecks: ReadonlySet<() => boolean>;
  update: (sessionId: string, patch: Partial<ChatDraft>) => void;
  clear: (sessionId: string) => void;
}>((set) => ({
  drafts: loadStored(),
  focusSessionId: null,
  attachmentChecks: new Set(),
  update: (sessionId, patch) =>
    set((state) => {
      const drafts = prune({
        ...state.drafts,
        [sessionId]: { ...emptyDraft, ...state.drafts[sessionId], ...patch },
      });
      scheduleStore(drafts);
      return { drafts };
    }),
  clear: (sessionId) =>
    set((state) => {
      if (!(sessionId in state.drafts)) return state;
      const drafts = { ...state.drafts };
      delete drafts[sessionId];
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      pendingDrafts = null;
      store(drafts);
      return { drafts };
    }),
}));

export function addDraftComment(key: string, comment: ChatComment) {
  const { drafts, update } = useChatDrafts.getState();
  update(key, { comments: [...(drafts[key]?.comments ?? []), comment] });
}
