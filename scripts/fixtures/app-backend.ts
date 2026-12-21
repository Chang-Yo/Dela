// Runs in the same child process as an installed app. No network or user data.
import { startApp } from '@dela-agent/sdk/runtime';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

startApp(async (ctx) => {
  const root = await ctx.storage.directory();
  await writeFile(join(root, 'sample.md'), '# Independent document');
  let connected = true;
  let read = false;
  const at = '2026-03-01T07:00:00.000Z';
  return {
    async call(method) {
      if (method === 'canExport') return ctx.capabilities.has('workspace.export');
      if (method === 'requestExport') return ctx.permissions.request('workspace.export');
      if (method === 'status') return { connected, read };
      if (method === 'ticket')
        return ctx.connections.call('demo.publisher/catalog.read', { id: 17 });
      if (method === 'logout') {
        connected = false;
        await ctx.invalidate();
        return;
      }
      if (method === 'badLogin')
        return ctx.browser.open({ url: 'https://unlisted.example/', title: 'test' });
      if (method === 'badExport') return ctx.workspace.exportPath('bad.txt', '../other.txt');
      if (method === 'newProject') return ctx.projects.create('操作测试');
      if (method === 'projects') return ctx.projects.list();
      if (method === 'file') return ctx.agent.file('sample.md');
      throw new Error('Unknown operation');
    },
    async provide(method, input) {
      const data = input as { name: string; caller: string; id: string | null };
      switch (method) {
        case 'account':
          return connected ? 'demo-local-id' : null;
        case 'library.references':
          return [
            { path: 'sample.md', title: '文档.md' },
            { path: '../other.txt', title: '越界文件' },
          ];
        case 'library.list':
          return [
            { id: 'folder', name: '资料示例', kind: 'folder', parentId: null },
            {
              id: 'file:1',
              name: '文档.md',
              kind: 'file',
              parentId: 'folder',
              links: ['https://example.invalid/item/1', 'https://unlisted.invalid/'],
            },
          ];
        case 'library.read':
          return { path: data.id === 'file:1' ? 'sample.md' : '../sample.md', name: '文档.md' };
        case 'notifications.pull':
          return [
            {
              id: 'msg:1',
              title: '示例消息',
              createdAt: at,
              readAt: read ? at : null,
              body: '资料已更新',
              params: { record: 1 },
            },
          ];
        case 'notifications.read':
          read = true;
          return;
        case 'tasks.groups':
          return [{ id: 'group', label: '练习' }];
        case 'tasks.list':
          return [
            {
              externalId: 'task-17',
              title: '示例任务',
              time: null,
              createdAt: at,
              completedAt: null,
              status: 'open',
            },
          ];
        case 'connection.call':
          if (data.name !== 'catalog.read' || data.caller !== 'demo.reader')
            throw new Error('错误来源');
          return { catalog: 17 };
        default:
          throw new Error('Unknown contribution');
      }
    },
  };
});
