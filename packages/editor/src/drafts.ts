// 草稿按文档保留；切换页面不释放，最后一个标签关闭时保存，失败则留在内存中供重开恢复。
import { create } from 'zustand';
import { relocateWorkspacePath } from '@dela-agent/platform/protocol/files';
import { updateDocumentViews } from './view-memory';
import { errorMessage } from '@dela-agent/platform/contract';

// 宿主可返回其他文件类型，只有带版本的 Markdown 或纯文本允许编辑。
export interface EditorDocument {
  title: string;
  format: 'markdown' | 'text' | 'binary' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image' | 'html';
  url?: string;
  text?: string;
  revision?: string;
  readOnly?: boolean;
  truncated?: boolean;
  large?: boolean;
  disableHighlighting?: boolean;
  dueAt?: string | null;
}

export type DocumentDraft = {
  content: EditorDocument;
  text: string;
  saving: boolean;
  error: string | null;
};

export const hasUnsavedText = (draft: DocumentDraft) => draft.text !== (draft.content.text ?? '');

type Store = {
  readVersion: (key: string) => Promise<EditorDocument>;
  drafts: Record<string, DocumentDraft>;
  load: (
    key: string,
    mode?: 'open' | 'refresh' | 'discard',
    initialContent?: EditorDocument,
  ) => Promise<void>;
  close: (key: string) => Promise<boolean>;
  edit: (key: string, text: string) => void;
  save: (key: string) => Promise<boolean>;
  relocatePaths: (from: string, to: string) => void;
  /** 在途读写与自动保存计时器不属于页面状态。 */
  loading: Record<string, Promise<void>>;
  saving: Record<string, Promise<boolean>>;
  scheduledSaves: Record<string, ReturnType<typeof setTimeout>>;
  openKeys: string[];
};

type HandleTable = 'loading' | 'saving' | 'scheduledSaves';

export function createDocumentDrafts(files: {
  read(id: string): Promise<EditorDocument>;
  saveNote(input: { id: string; text: string; revision: string }): Promise<string>;
  onRelocate?(from: string, to: string): void;
}) {
  return create<Store>((set, get) => {
    const setHandle = <Table extends HandleTable>(
      table: Table,
      key: string,
      value: Store[Table][string] | undefined,
    ) =>
      set((state) => {
        const rest = Object.fromEntries(
          Object.entries(state[table]).filter(([name]) => name !== key),
        );
        return {
          [table]: value === undefined ? rest : { ...rest, [key]: value },
        } as Partial<Store>;
      });

    return {
      readVersion: (key) => files.read(key),
      drafts: {},
      loading: {},
      saving: {},
      scheduledSaves: {},
      openKeys: [],
      relocatePaths: (from, to) => {
        files.onRelocate?.(from, to);
        updateDocumentViews(from, to);
        const drafts: Record<string, DocumentDraft> = {};
        for (const [key, draft] of Object.entries(get().drafts)) {
          const next = relocateWorkspacePath(key, from, to);
          drafts[next] =
            next === key
              ? draft
              : {
                  ...draft,
                  content: {
                    ...draft.content,
                    title: next.split(next.startsWith('/') ? '/' : /[\\/]/).at(-1)!,
                  },
                };
        }
        set({
          drafts,
          openKeys: get().openKeys.map((key) => relocateWorkspacePath(key, from, to)),
        });
      },
      load: async (key, mode = 'open', initialContent) => {
        if (mode === 'open') {
          if (!get().openKeys.includes(key)) set({ openKeys: [...get().openKeys, key] });
          if (get().drafts[key]) return;
          const pending = get().loading[key];
          if (pending) return pending;
        }
        if (!get().openKeys.includes(key)) return;
        if (get().drafts[key]?.saving) {
          const pending = get().saving[key];
          if (!pending || !(await pending)) return;
        }
        const started = get().drafts[key];
        if (mode !== 'discard' && started && hasUnsavedText(started)) return;
        const read = initialContent ? Promise.resolve(initialContent) : files.read(key);
        const work = read
          .then((content) => {
            // 后发的刷新取代旧读取。读取期间发生的编辑、保存和关闭均优先。
            if (
              get().loading[key] !== work ||
              get().drafts[key] !== started ||
              !get().openKeys.includes(key)
            )
              return;
            set((s) => ({
              drafts: {
                ...s.drafts,
                [key]: {
                  content,
                  text: content.text ?? '',
                  saving: false,
                  error: null,
                },
              },
            }));
          })
          .catch((error) => {
            if (get().loading[key] === work) throw error;
          })
          .finally(() => {
            if (get().loading[key] === work) setHandle('loading', key, undefined);
          });
        setHandle('loading', key, work);
        return work;
      },
      close: async (key) => {
        const released = get().openKeys.filter((id) => id !== key);
        set({ openKeys: released });
        const keep = () => {
          if (!get().openKeys.includes(key)) set({ openKeys: [...get().openKeys, key] });
          return false;
        };
        const timer = get().scheduledSaves[key];
        if (timer) {
          clearTimeout(timer);
          setHandle('scheduledSaves', key, undefined);
        }
        const draft = get().drafts[key];
        if (draft && (draft.saving || hasUnsavedText(draft))) {
          if (!(await get().save(key))) return keep();
        }
        const current = get().drafts[key];
        if (current && (current.saving || hasUnsavedText(current))) return keep();
        if (get().openKeys.includes(key)) return true;
        updateDocumentViews(key, null);
        set((state) => {
          const drafts = { ...state.drafts };
          delete drafts[key];
          return { drafts };
        });
        return true;
      },
      edit: (key, text) => {
        if (!get().drafts[key]) return;
        set((s) => ({ drafts: { ...s.drafts, [key]: { ...s.drafts[key]!, text, error: null } } }));
        clearTimeout(get().scheduledSaves[key]);
        setHandle(
          'scheduledSaves',
          key,
          setTimeout(() => {
            setHandle('scheduledSaves', key, undefined);
            void get().save(key);
          }, 600),
        );
      },
      save: (key) => {
        const existing = get().saving[key];
        if (existing) return existing;
        const timer = get().scheduledSaves[key];
        if (timer) {
          clearTimeout(timer);
          setHandle('scheduledSaves', key, undefined);
        }
        const task = (async (): Promise<boolean> => {
          while (true) {
            const draft = get().drafts[key];
            if (!draft) return true;
            if (!hasUnsavedText(draft)) return true;
            if (!draft.content.revision) {
              const message = '此文档没有可用的保存版本。';
              set((s) => ({
                drafts: s.drafts[key]
                  ? { ...s.drafts, [key]: { ...s.drafts[key]!, saving: false, error: message } }
                  : s.drafts,
              }));
              return false;
            }
            const text = draft.text;
            set((s) => ({
              drafts: s.drafts[key]
                ? { ...s.drafts, [key]: { ...s.drafts[key]!, saving: true } }
                : s.drafts,
            }));
            try {
              const revision = await files.saveNote({
                id: key,
                text,
                revision: draft.content.revision,
              });
              set((s) => {
                const current = s.drafts[key];
                if (!current) return s;
                return {
                  drafts: {
                    ...s.drafts,
                    [key]: {
                      ...current,
                      content: { ...current.content, text, revision },
                      saving: false,
                      error: null,
                    },
                  },
                };
              });
            } catch (error) {
              set((s) => ({
                drafts: s.drafts[key]
                  ? {
                      ...s.drafts,
                      [key]: { ...s.drafts[key]!, saving: false, error: errorMessage(error) },
                    }
                  : s.drafts,
              }));
              return false;
            }
          }
        })();
        setHandle('saving', key, task);
        const settle = () => {
          if (get().saving[key] === task) setHandle('saving', key, undefined);
        };
        void task.then(settle, settle);
        return task;
      },
    };
  });
}
