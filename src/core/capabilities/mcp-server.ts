import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { setGlobalProxyFromEnv } from 'node:http';
import { z } from 'zod';
import { Redactor } from '../observability/redact';
import { proxyEnvironmentKey } from '../ports';
import { closeScriptDatabase } from '../data/local';
import { describeMcpTools, type BuiltinMcp } from './domain-tools';

export function serveBuiltinMcp(service: BuiltinMcp) {
  // 校园请求沿用桌面网络策略，避免继承调用方给模型设置的代理。
  if (process.env.NODE_USE_ENV_PROXY === '1') {
    setGlobalProxyFromEnv({ ...process.env, no_proxy: '*' });
    for (const key of Object.keys(process.env)) {
      if (proxyEnvironmentKey.test(key)) delete process.env[key];
    }
  }
  const redactor = new Redactor();
  const commands = new Map(Object.entries(service.commands));
  const tools = describeMcpTools(service);
  const handle = serveStdio(() => {
    const server = new Server(
      { name: `dela-${service.id}`, version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: service.instructions },
    );
    server.setRequestHandler('tools/list', () => ({ tools }));
    server.setRequestHandler('tools/call', async ({ params }) => {
      const command = commands.get(params.name);
      if (!command) {
        return { isError: true, content: [{ type: 'text', text: 'Unknown tool.' }] };
      }
      try {
        const value = await command.execute(params.arguments ?? {});
        const result =
          value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : { result: value ?? null };
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        const text =
          error instanceof z.ZodError
            ? z.prettifyError(error)
            : error instanceof Error
              ? error.message
              : 'Tool execution failed.';
        return { isError: true, content: [{ type: 'text', text: redactor.text(text) }] };
      }
    });
    return server;
  });
  process.stdin.once('end', () => void handle.close().finally(closeScriptDatabase));
}
