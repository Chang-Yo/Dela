import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { coreSchema } from '../../../core/data/schema';
import { provideTestHostPorts } from '../../../core/test/host-mock';
import { parseRemoteNodeId } from '../../remotes/contract';
import { chatModule } from '..';

it('在 Dela 中打开改动时按会话目录定位远程文件，禁止越出项目或交给本机打开', () => {
  const db = new Database(':memory:');
  const sessionId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const root = '/home/user/project';
  try {
    for (const table of coreSchema.tables) db.exec(table);
    db.prepare(
      "INSERT INTO sessions (id, project_id, cwd, file, created_at, updated_at) VALUES (?, ?, ?, '', '', '')",
    ).run(sessionId, projectId, `${root}/sub`);
    provideTestHostPorts({
      database: () => db,
      projects: {
        find: () => ({ name: '远程项目', path: root }),
        local: () => [],
        remoteOf: (id) => ({
          id,
          path: root,
          remoteId: 'host',
          label: 'test',
          target: { host: 'example.invalid' },
        }),
      },
    });
    const ipc = chatModule.ipc!;
    const input = { sessionId, path: '文档/测试 1.md' };
    const id = ipc.call('locateFile', input) as string;
    expect(parseRemoteNodeId(id)).toEqual({ projectId, path: `${root}/sub/${input.path}` });
    expect(() => ipc.call('locateFile', { sessionId, path: '../../other/a.md' })).toThrow();
    expect(() => ipc.call('revealFile', input)).toThrow();
    db.prepare('UPDATE sessions SET cwd = NULL WHERE id = ?').run(sessionId);
    expect(ipc.call('locateFile', { sessionId, path: 'sub/' + input.path })).toBe(id);
  } finally {
    db.close();
  }
});
