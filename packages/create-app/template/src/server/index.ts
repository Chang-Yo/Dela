import { startApp } from '@dela-agent/sdk/runtime';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { serverApi } from '../api';

startApp(async (context) => {
  const api = serverApi(context);
  const read = async () => (await api.storage.get<string>('note')) ?? '';
  const mcp = new McpServer({ name: api.app.id, version: api.app.version });
  mcp.registerTool(
    'read_note',
    {
      description: '读取用户在速记页面最后一次保存的文字。',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => ({
      content: [{ type: 'text' as const, text: (await read()) || '还没有保存速记。' }],
    }),
  );
  await mcp.connect(new StdioServerTransport());
  return {
    // 页面只可调用下列命名操作。切勿把任意输入转发到 ctx 或 provide。
    async call(method, input) {
      if (method === 'read') return read();
      if (method === 'save') {
        const note = z.string().max(4000).parse(input);
        await api.storage.set('note', note);
        return;
      }
      throw new Error('不支持的操作');
    },
    // 需要提供搜索、通知等功能时，在此增加 provide(method, input) 并在清单声明。
    dispose: () => mcp.close(),
  };
});
