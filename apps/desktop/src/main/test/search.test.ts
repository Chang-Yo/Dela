// 全局搜索对着 database.ts 建出来的真实表跑：影子 schema 曾经凭空补过列，让引用不存在的列也能全绿。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => state.root, isPackaged: false, getAppPath: () => process.cwd() },
  ipcMain: { handle: vi.fn() },
}));

import { closeDatabase, getDatabase, openDatabase } from '@dela-agent/harness/database';
import type { SearchGroup } from '../../../../../host/search/contract';
import { searchModule } from '../../../../../host/search';
import { remotesModule } from '../../modules/remotes';
import { workspaceModule } from '../../modules/workspace';
import { registerSearchProvider } from '../../../../../host/search';
import { provideTestHostPorts } from '@dela-agent/harness/testing';

const timestamp = '2026-09-16T12:00:00.000Z';
const run = (sql: string, ...values: unknown[]) =>
  getDatabase()
    .prepare(sql)
    .run(...values);
const querySearch = (query: string) =>
  searchModule.ipc?.call('query', query) as Promise<SearchGroup[]>;
const hitsOf = async (query: string, group: string) =>
  (await querySearch(query)).find((item) => item.id === group)?.hits ?? [];

beforeAll(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-search-'));
  provideTestHostPorts({ database: getDatabase, paths: { userData: () => state.root } });
  openDatabase([remotesModule, workspaceModule]);
  workspaceModule.register?.();
});
afterAll(() => {
  closeDatabase();
  rmSync(state.root, { recursive: true, force: true });
});
beforeEach(() => {
  run('DELETE FROM sessions');
  run("DELETE FROM workspace_entries WHERE kind='project'");
});

describe('global search', () => {
  it('把 LIKE 通配符当作字面量匹配', async () => {
    for (const title of ['100%_! exact', '100xx exact'])
      run(
        "INSERT INTO workspace_entries (id,name,kind,updated_at) VALUES (?,?,'project',?)",
        title,
        title,
        timestamp,
      );
    expect((await hitsOf('100%_! exact', 'project')).map((hit) => hit.title)).toEqual([
      '100%_! exact',
    ]);
  });

  it('按标题搜到顶层会话并带上项目身份，子 Agent 会话不进搜索', async () => {
    run(
      "INSERT INTO workspace_entries (id, name, kind, updated_at) VALUES ('p1', '毕业设计', 'project', ?)",
      timestamp,
    );
    const insertSession = (id: string, projectId: string | null, parentId: string | null) =>
      run(
        'INSERT INTO sessions (id, project_id, file, title, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        projectId,
        `${id}.jsonl`,
        `资料讨论 ${id}`,
        parentId,
        timestamp,
        timestamp,
      );
    insertSession('in-project', 'p1', null);
    insertSession('home', null, null);
    insertSession('child', 'p1', 'in-project');

    expect(await hitsOf('资料讨论', 'chat')).toEqual([
      expect.objectContaining({
        id: 'in-project',
        subtitle: '毕业设计',
        target: { page: 'chat', projectId: 'p1', sessionId: 'in-project' },
      }),
      expect.objectContaining({ id: 'home', subtitle: '首页' }),
    ]);
    expect((await hitsOf('', 'chat')).map((hit) => hit.id)).not.toContain('child');
  });

  it('在搜索过程中移除来源时丢弃结果', async () => {
    const lifetime = new AbortController();
    registerSearchProvider(
      {
        id: 'demo',
        label: '示例',
        icon: 'file',
        async search(query) {
          return [
            {
              id: 'id',
              title: query,
              subtitle: null,
              target: { page: 'application', id: 'demo.app', view: 'main' },
            },
          ];
        },
      },
      lifetime.signal,
    );
    expect(await hitsOf('课程资料', 'demo')).toHaveLength(1);
    const result = hitsOf('课程资料', 'demo');
    lifetime.abort();
    expect(await result).toEqual([]);
    expect(await hitsOf('课程资料', 'demo')).toEqual([]);
  });
});
