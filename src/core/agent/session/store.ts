// 会话存储：SQLite 只存索引（项目归属、cwd、标题、置顶、归档、模型选择与 JSONL 路径），
// 完整记录是 Pi 的会话文件。cwd 解析失败直接报错，不静默换目录。
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import {
  SESSION_LIST_LIMIT,
  SESSION_TITLE_LIMIT,
  type ChatSessionSummary,
} from '../../protocol/agent';
import { llmModelSettings } from '../../protocol/llm-models';
import type { StoredLlmProvider } from '../llm-config';
import { hostPorts } from '../../ports';
import { llmProviders, usableLlmProviders } from '../providers';
import type { SessionModel } from '../pi';

export interface SessionRow {
  id: string;
  project_id: string | null;
  cwd: string | null;
  file: string;
  title: string;
  provider_id: string | null;
  model: string | null;
  effort: string | null;
  parent_id: string | null;
  sidechat_start: string | null;
  archived: number;
  message_count: number;
}

export function row(id: string): SessionRow {
  const found = hostPorts()
    .database()
    .prepare(
      `SELECT id, project_id, cwd, file, title, provider_id, model, effort, parent_id,
        sidechat_start, archived, message_count FROM sessions WHERE id=?`,
    )
    .get(id) as SessionRow | undefined;
  if (!found) throw new Error('会话不存在');
  return found;
}

function workspaceRoot() {
  const root = join(hostPorts().paths.storage(), 'workspace');
  mkdirSync(root, { recursive: true });
  return root;
}

function chatSessionDirectory(id: string, directory: string) {
  const dir = join(hostPorts().paths.storage(), directory, id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 会话工作目录：会话自己的 cwd 优先；为 NULL 时按项目条目解析（通用会话用工作区根）。缺失即报错。
 *  远程项目的路径在远端，本地没有对应目录，因此跳过本地存在性检查。 */
export function sessionCwd(projectId: string | null, stored: string | null): string {
  if (stored) return stored;
  const path = projectId === null ? workspaceRoot() : hostPorts().projects.find(projectId)?.path;
  if (!path) throw new Error('项目不存在');
  if (projectId && hostPorts().projects.remoteOf(projectId)) return path;
  if (!existsSync(path) || !statSync(path).isDirectory())
    throw new Error(`项目目录不存在：${path}`);
  return path;
}

export const isRemoteSession = (meta: SessionRow) =>
  Boolean(meta.project_id && hostPorts().projects.remoteOf(meta.project_id));

export type ModelChoice =
  | { kind: 'none' }
  | {
      kind: 'unavailable';
      providerId: string;
      providerName: string | null;
      model: string;
      effort: string | null;
    }
  | {
      kind: 'ready';
      selection: SessionModel;
      effortLevels: string[];
      stored: boolean;
    };

function readyChoice(
  provider: StoredLlmProvider,
  model: string,
  effort: string | null,
  stored: boolean,
): ModelChoice {
  const settings = llmModelSettings(provider, model);
  const valid = effort && settings.effortLevels.includes(effort) ? effort : null;
  return {
    kind: 'ready',
    selection: { provider, model, effort: valid ?? settings.effort ?? null },
    effortLevels: settings.effortLevels,
    stored,
  };
}

/** 会话自己的选择优先；从未选过的沿用最近发过消息的会话，那个也用不了时取第一个可用提供商的首个模型。 */
export function modelChoice(meta: SessionRow): ModelChoice {
  const providers = llmProviders();
  const usable = usableLlmProviders(providers);
  if (meta.provider_id && meta.model) {
    const provider = usable.find(({ id }) => id === meta.provider_id);
    if (provider?.models.includes(meta.model))
      return readyChoice(provider, meta.model, meta.effort, true);
    return {
      kind: 'unavailable',
      providerId: meta.provider_id,
      providerName: providers.find(({ id }) => id === meta.provider_id)?.name ?? null,
      model: meta.model,
      effort: meta.effort,
    };
  }
  const recent = latestSessionModel(null);
  const inherited = recent && usable.find(({ id }) => id === recent.provider_id);
  if (inherited && recent.model && inherited.models.includes(recent.model))
    return readyChoice(inherited, recent.model, recent.effort, false);
  const first = usable[0];
  return first ? readyChoice(first, first.models[0]!, null, false) : { kind: 'none' };
}

export function latestSessionModel(
  projectId: string | null,
): Pick<SessionRow, 'provider_id' | 'model' | 'effort'> | undefined {
  const where = projectId ? 'AND project_id = ?' : '';
  return hostPorts()
    .database()
    .prepare(
      `SELECT provider_id, model, effort FROM sessions
       WHERE message_count > 0 AND provider_id IS NOT NULL AND sidechat_start IS NULL ${where}
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(...(projectId ? [projectId] : [])) as
    | Pick<SessionRow, 'provider_id' | 'model' | 'effort'>
    | undefined;
}

export function readySelection(meta: SessionRow): Extract<ModelChoice, { kind: 'ready' }> {
  const choice = modelChoice(meta);
  if (choice.kind === 'none') throw new Error('请先在设置中配置模型服务');
  if (choice.kind === 'unavailable')
    throw new Error('这个会话的模型已停用或被移除，请在输入框里另选模型');
  return choice;
}

export function storeModel(id: string, providerId: string, model: string, effort: string | null) {
  hostPorts()
    .database()
    .prepare('UPDATE sessions SET provider_id=?, model=?, effort=? WHERE id=?')
    .run(providerId, model, effort, id);
}

export function storeSessionFile(id: string, file: string) {
  hostPorts().database().prepare('UPDATE sessions SET file=? WHERE id=?').run(file, id);
}

export function storeTitle(id: string, title: string) {
  const saved = Array.from(title).slice(0, SESSION_TITLE_LIMIT).join('');
  hostPorts().database().prepare('UPDATE sessions SET title=? WHERE id=?').run(saved, id);
  return saved;
}

export function storeGeneratedTitle(id: string, fallback: string, title: string) {
  return hostPorts()
    .database()
    .prepare('UPDATE sessions SET title=? WHERE id=? AND title=? RETURNING project_id AS projectId')
    .get(title, id, fallback) as { projectId: string | null } | undefined;
}

export function storeActivity(id: string, messageCount: number) {
  hostPorts()
    .database()
    .prepare('UPDATE sessions SET message_count=?, updated_at=? WHERE id=?')
    .run(messageCount, new Date().toISOString(), id);
}

export function storeVisibility(id: string, patch: { archived?: boolean; pinned?: boolean }) {
  const db = hostPorts().database();
  if (patch.archived !== undefined)
    db.prepare('UPDATE sessions SET archived=? WHERE id=? OR parent_id=?').run(
      Number(patch.archived),
      id,
      id,
    );
  if (patch.pinned !== undefined)
    db.prepare('UPDATE sessions SET pinned=? WHERE id=?').run(Number(patch.pinned), id);
}

export function archiveProject(projectId: string | null): string[] {
  const db = hostPorts().database();
  const ids = db
    .prepare('SELECT id FROM sessions WHERE project_id IS ? AND archived = 0')
    .all(projectId) as { id: string }[];
  db.prepare('UPDATE sessions SET archived=1 WHERE project_id IS ?').run(projectId);
  return ids.map(({ id }) => id);
}

/** 项目降为文件夹后，名下会话转为随聊。 */
export function detachProjectSessions(projectId: string): void {
  hostPorts()
    .database()
    .prepare('UPDATE sessions SET project_id=NULL WHERE project_id=?')
    .run(projectId);
}

export const childSessionIds = (id: string) =>
  (
    hostPorts().database().prepare('SELECT id FROM sessions WHERE parent_id=?').all(id) as {
      id: string;
    }[]
  ).map((child) => child.id);

/** 项目名下的顶层会话（含归档），子会话随父会话处理。 */
export const projectSessionIds = (projectId: string) =>
  (
    hostPorts()
      .database()
      .prepare('SELECT id FROM sessions WHERE project_id=? AND parent_id IS NULL')
      .all(projectId) as { id: string }[]
  ).map((session) => session.id);

/** 全局搜索只按标题匹配顶层会话，最近更新的在前。 */
export function searchSessionTitles(
  query: string,
  limit: number,
): { id: string; projectId: string | null; title: string }[] {
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
  return hostPorts()
    .database()
    .prepare(
      `SELECT id, project_id AS projectId, title FROM sessions WHERE parent_id IS NULL
       ${query ? "AND title LIKE ? ESCAPE '\\'" : ''} ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(...(query ? [pattern, limit] : [limit])) as {
    id: string;
    projectId: string | null;
    title: string;
  }[];
}

export function removeSession(id: string) {
  hostPorts().database().prepare('DELETE FROM sessions WHERE id=?').run(id);
}

const summaryColumns =
  'id, title, pinned, project_id AS projectId, updated_at AS updatedAt, created_at AS createdAt';
// 命名过或已有旁问的主会话需要保留入口，点“新对话”也不应复用它。
const unnamedEmpty = `message_count = 0 AND title = '新对话' AND NOT EXISTS (
  SELECT 1 FROM sessions child WHERE child.parent_id = sessions.id AND child.sidechat_start IS NOT NULL
)`;
type SummaryRow = Omit<ChatSessionSummary, 'pinned'> & { pinned: number };
const toSummary = (row: SummaryRow): ChatSessionSummary => ({
  ...row,
  pinned: row.pinned === 1,
});

export function listSessions(
  projectId: string | null,
  query: string,
  limit: number | 'all' = SESSION_LIST_LIMIT,
): ChatSessionSummary[] {
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
  return hostPorts()
    .database()
    .prepare(
      `SELECT ${summaryColumns} FROM sessions WHERE project_id IS ? AND archived = 0 AND NOT (${unnamedEmpty}) AND parent_id IS NULL
       ${query ? "AND title LIKE ? ESCAPE '\\'" : ''} ORDER BY pinned DESC, updated_at DESC LIMIT ?`,
    )
    .all(projectId, ...(query ? [pattern] : []), limit === 'all' ? -1 : limit)
    .map((row) => toSummary(row as SummaryRow));
}

export function sessionTabInfo(ids: string[]) {
  const rows = hostPorts()
    .database()
    .prepare(
      `SELECT id, title, parent_id, sidechat_start FROM sessions
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(ids)) as Pick<
    SessionRow,
    'id' | 'title' | 'parent_id' | 'sidechat_start'
  >[];
  return Object.fromEntries(
    rows.map(({ id, title, parent_id, sidechat_start }) => [
      id,
      { title, subagent: parent_id !== null && sidechat_start === null },
    ]),
  );
}

export function archivedSessions(): ChatSessionSummary[] {
  return hostPorts()
    .database()
    .prepare(
      `SELECT ${summaryColumns} FROM sessions WHERE archived = 1 AND parent_id IS NULL
       ORDER BY updated_at DESC`,
    )
    .all()
    .map((row) => toSummary(row as SummaryRow));
}

/** 通用池的空会话入口：只复用 cwd 在 chat-sessions 之下的；cwd 为 NULL 或建在别处的旧会话不认。 */
function emptyGeneralSessionId(): string | undefined {
  const privateRoot = join(hostPorts().paths.storage(), 'chat-sessions', sep);
  const row = hostPorts()
    .database()
    .prepare(
      `SELECT id FROM sessions WHERE project_id IS NULL AND archived = 0 AND ${unnamedEmpty}
       AND parent_id IS NULL AND substr(cwd, 1, ?) = ?
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(privateRoot.length, privateRoot) as { id: string } | undefined;
  return row?.id;
}

export function emptySessionId(projectId: string | null): string | undefined {
  if (projectId === null) return emptyGeneralSessionId();
  return (
    hostPorts()
      .database()
      .prepare(
        `SELECT id FROM sessions WHERE project_id IS ? AND archived = 0 AND ${unnamedEmpty} AND parent_id IS NULL ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(projectId) as { id: string } | undefined
  )?.id;
}

/** 文件在首条消息后由 Pi 写出。通用会话建自己的私有目录并写进 cwd 列，项目会话留 NULL 继续按项目目录解析。 */
export function insertSession(projectId: string | null, directory = 'chat-sessions'): string {
  const id = randomUUID();
  const cwd = projectId !== null ? null : chatSessionDirectory(id, directory);
  const now = new Date().toISOString();
  hostPorts()
    .database()
    .prepare(
      'INSERT INTO sessions (id, project_id, cwd, file, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(id, projectId, cwd, '', now, now);
  return id;
}

export function adoptSessionFile(meta: SessionRow, file: string, titlePrefix: string): string {
  const id = randomUUID();
  const userMessages = requirePiSync()
    .SessionManager.open(file)
    .buildSessionContext()
    .messages.filter((message) => message.role === 'user').length;
  const now = new Date().toISOString();
  hostPorts()
    .database()
    .prepare(
      `INSERT INTO sessions (id, project_id, cwd, file, title, message_count, provider_id, model, effort, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      meta.project_id,
      meta.cwd,
      file,
      `${titlePrefix}${meta.title}`.slice(0, 60),
      userMessages,
      meta.provider_id,
      meta.model,
      meta.effort,
      now,
      now,
    );
  return id;
}

export function listChildSessions(parentId: string, kind: 'sidechat' | 'subagent') {
  return hostPorts()
    .database()
    .prepare(
      `SELECT id, title FROM sessions WHERE parent_id=? AND (sidechat_start IS NOT NULL)=?
       AND archived=0 ORDER BY updated_at DESC, rowid DESC`,
    )
    .all(parentId, Number(kind === 'sidechat')) as Pick<SessionRow, 'id' | 'title'>[];
}

export function emptySidechatId(parentId: string) {
  const found = hostPorts()
    .database()
    .prepare(
      `SELECT id FROM sessions WHERE parent_id=? AND sidechat_start IS NOT NULL
       AND archived=0 AND message_count=0 AND title='新旁问' ORDER BY rowid DESC LIMIT 1`,
    )
    .get(parentId) as { id: string } | undefined;
  return found?.id;
}

export function insertChildSession(
  parent: SessionRow,
  title: string,
  cwd: string | null,
  sidechat?: { file: string; start: string },
): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  hostPorts()
    .database()
    .prepare(
      `INSERT INTO sessions (id, project_id, cwd, file, title, provider_id, model, effort, parent_id, sidechat_start, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      parent.project_id,
      cwd,
      sidechat?.file ?? '',
      title.slice(0, SESSION_TITLE_LIMIT),
      parent.provider_id,
      parent.model,
      parent.effort,
      parent.id,
      sidechat?.start ?? null,
      now,
      now,
    );
  return id;
}

let piSync: typeof import('@earendil-works/pi-coding-agent') | undefined;
/** 读历史不能等异步加载：启动时先 preloadPi，之后同步取用。 */
export function requirePiSync() {
  if (!piSync) throw new Error('Pi 尚未加载');
  return piSync;
}
export async function preloadPi() {
  const { loadPi } = await import('../pi');
  piSync = await loadPi();
}
