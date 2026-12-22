import { create } from 'zustand';
import { z } from 'zod';
import {
  chatImageSchema,
  type ChatImage,
  type ChatComment,
} from '@dela-agent/platform/protocol/agent';
import { readLegacyChatImages } from '@dela-agent/platform/protocol/chat-input';

/** session：# 引用的同项目会话，key 是 sessionId；其余是 @ 引用的文件，key 是绝对路径。 */
export type ChatReference = { key: string; title: string; session?: true };

type ChatDraft = {
  prompt: string;
  images?: ChatImage[];
  comments?: ChatComment[];
  /** 已识别的文件路径映射，供草稿与撤销恢复；实际发送的引用由正文决定。 */
  references?: ChatReference[];
};

const referencesSchema = z.array(z.object({ key: z.string(), title: z.string() }));

export const emptyDraft: ChatDraft = { prompt: '', images: [] };

const STORAGE_KEY = 'dela.session.drafts';
const MAX_SESSIONS = 30;
function localDrafts(drafts: Record<string, ChatDraft>) {
  return Object.fromEntries(
    Object.entries(drafts).filter(
      ([id]) => !id.startsWith('remote:') && !id.startsWith('sidechat:remote:'),
    ),
  );
}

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
  localStorage.setItem(STORAGE_KEY, JSON.stringify(localDrafts(drafts)));
}

const isComment = (value: unknown): value is ChatComment =>
  Boolean(value) &&
  typeof value === 'object' &&
  typeof (value as ChatComment).quote === 'string' &&
  typeof (value as ChatComment).comment === 'string';

function loadStored(): Record<string, ChatDraft> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const drafts: Record<string, ChatDraft> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        !key.startsWith('remote:') &&
        !key.startsWith('sidechat:') &&
        value &&
        typeof value === 'object' &&
        'prompt' in value &&
        typeof value.prompt === 'string'
      ) {
        const comments =
          'comments' in value && Array.isArray(value.comments) && value.comments.every(isComment)
            ? value.comments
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

function store(drafts: Record<string, ChatDraft>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(localDrafts(drafts)));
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
  /** 各会话视图登记的「还有未发送附件」检查：安装更新前据此拦截。 */
  attachmentChecks: ReadonlySet<() => boolean>;
  update: (sessionId: string, patch: Partial<ChatDraft>) => void;
  clear: (sessionId: string) => void;
}>((set) => ({
  drafts: loadStored(),
  attachmentChecks: new Set(),
  update: (sessionId, patch) =>
    set((state) => {
      const drafts = prune({
        ...state.drafts,
        [sessionId]: { ...emptyDraft, ...state.drafts[sessionId], ...patch },
      });
      store(drafts);
      return { drafts };
    }),
  clear: (sessionId) =>
    set((state) => {
      if (!(sessionId in state.drafts)) return state;
      const drafts = { ...state.drafts };
      delete drafts[sessionId];
      store(drafts);
      return { drafts };
    }),
}));
