import { localDatabase } from '@dela-agent/platform/data/local';
import { todoTimeRange, type TodoGroup, type TodoItem } from './contract';

export { todoInRange } from './contract';

/** 来源提供的条目：只含来源知道的内容，条目 id 由待办拼上来源与账号生成。 */
export type SourceTask = Pick<
  TodoItem,
  'title' | 'time' | 'status' | 'statusLabel' | 'completedAt' | 'url' | 'bodyHtml' | 'createdAt'
> & { externalId: string };

/** 外部任务来源。按分组逐个同步，一组失败不影响其他组。 */
export interface TaskSource {
  id: string;
  agent?: boolean;
  /** 筛选标签与通知里的名字，例如「课程作业」。 */
  label: string;
  /** 打开条目原页面的按钮文字，例如「打开课程页面」。 */
  openLabel?: string;
  /** 当前账号的指纹，未登录时为 null；换账号后旧账号的条目不再显示。 */
  owner(): string | null;
  groups(): Promise<TodoGroup[]>;
  tasks(group: TodoGroup): Promise<SourceTask[]>;
}

type TodoRow = {
  id: string;
  owner: string;
  data: string;
  read_at: string | null;
  notice_at: string | null;
};
type SyncState = { syncedAt: string | null; error: string | null; groups: string[] };

function syncKey(source: Pick<TaskSource, 'id'>, owner: string) {
  return `todo-sync:${source.id}:${owner}`;
}

export function syncState(source: Pick<TaskSource, 'id'>, owner: string): SyncState {
  const row = localDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(syncKey(source, owner)) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : { syncedAt: null, error: null, groups: [] };
}

const ownerIn = (list: string[]) => `owner IN (${list.map(() => '?').join(',')})`;

export function taskRows(list: string[]): TodoRow[] {
  return localDatabase()
    .prepare(`SELECT * FROM todo_items WHERE ${ownerIn(list)}`)
    .all(...list) as TodoRow[];
}

const startsAt = (item: TodoItem) => (item.time ? todoTimeRange(item.time)[0] : Infinity);

export function taskItems(list: string[]): TodoItem[] {
  return taskRows(list)
    .map((row) => ({ ...JSON.parse(row.data), readAt: row.read_at }) as TodoItem)
    .sort((a, b) => startsAt(a) - startsAt(b) || a.title.localeCompare(b.title));
}

export function getTaskSourceState(source: TaskSource) {
  const owner = source.owner();
  const sync = owner ? syncState(source, owner) : null;
  return {
    items: owner ? taskItems([owner]).filter((item) => item.source === source.id) : [],
    syncedAt: sync?.syncedAt ?? null,
    error: sync?.error ?? null,
  };
}

export function saveLocalTask(item: TodoItem) {
  localDatabase()
    .prepare(
      "INSERT INTO todo_items(id, owner, data, read_at) VALUES (?, 'local', ?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE owner='local'",
    )
    .run(item.id, JSON.stringify(item), item.readAt);
}

export function removeLocalTask(id: string) {
  localDatabase().prepare("DELETE FROM todo_items WHERE id=? AND owner='local'").run(id);
}

export function markTasksRead(list: string[], id: string | null) {
  localDatabase()
    .prepare(
      `UPDATE todo_items SET read_at=COALESCE(read_at, ?) WHERE ${ownerIn(list)} AND (? IS NULL OR id=?)`,
    )
    .run(new Date().toISOString(), ...list, id, id);
}

export function pendingTaskRows(list: string[], since: string) {
  return localDatabase()
    .prepare(
      `SELECT data, notice_at FROM todo_items WHERE ${ownerIn(list)} AND notice_at >= ? AND read_at IS NULL ORDER BY notice_at`,
    )
    .all(...list, since) as { data: string; notice_at: string }[];
}

export async function syncTaskSource(
  source: TaskSource,
  onNew?: (item: TodoItem, createdAt: string) => void,
): Promise<void> {
  const owner = source.owner();
  if (!owner) return;
  const db = localDatabase();
  const previous = syncState(source, owner);
  const successful = new Set(previous.groups);
  const errors: string[] = [];
  const groupIds = db.prepare(
    "SELECT id FROM todo_items WHERE owner=? AND json_extract(data, '$.source')=? AND json_extract(data, '$.group.id')=?",
  );
  try {
    for (const group of await source.groups()) {
      if (source.owner() !== owner) return;
      try {
        const tasks = await source.tasks(group);
        if (source.owner() !== owner) return;
        const now = new Date().toISOString();
        const synced = successful.has(group.id);
        const existingIds = new Set(
          (groupIds.all(owner, source.id, group.id) as { id: string }[]).map((row) => row.id),
        );
        const ids = new Set<string>();
        // 历史导入静默，后续同步新增的条目在提交后通知调用方。
        const freshNotices: TodoItem[] = [];
        db.prepare('BEGIN').run();
        try {
          for (const { externalId, ...task } of tasks) {
            const item: TodoItem = {
              ...task,
              id: `${source.id}:${owner}:${externalId}`,
              source: source.id,
              notes: '',
              group,
              readAt: null,
              syncedAt: now,
            };
            ids.add(item.id);
            // 已读与完成独立；更新状态时绝不重置 read_at 或生成第二条通知。
            db.prepare(
              'INSERT INTO todo_items(id, owner, data, read_at, notice_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
            ).run(item.id, owner, JSON.stringify(item), synced ? null : now, synced ? now : null);
            if (synced && !existingIds.has(item.id)) freshNotices.push(item);
          }
          for (const id of existingIds)
            if (!ids.has(id)) db.prepare('DELETE FROM todo_items WHERE id=?').run(id);
          db.prepare('COMMIT').run();
        } catch (error) {
          db.prepare('ROLLBACK').run();
          throw error;
        }
        for (const item of freshNotices) onNew?.(item, now);
        successful.add(group.id);
      } catch (error) {
        errors.push(`${group.label}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  if (source.owner() === owner) {
    db.prepare('INSERT OR REPLACE INTO workspace_settings(key, value) VALUES (?, ?)').run(
      syncKey(source, owner),
      JSON.stringify({
        syncedAt: errors.length ? previous.syncedAt : new Date().toISOString(),
        error: errors.join('\n') || null,
        groups: [...successful],
      } satisfies SyncState),
    );
  }
}
