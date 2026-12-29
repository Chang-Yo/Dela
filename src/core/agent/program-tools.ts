import type {
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
  ToolInfo,
} from '@earendil-works/pi-coding-agent';
import type { DiscoveryTool } from '@earendil-works/pi-codemode/discovery';
import { z } from 'zod';
import { createLogger } from '../observability';
import { webSearchSourcesSchema } from '../protocol/agent';
import type { DiffStat } from '../protocol/diff';

const toolLog = createLogger('agent.tool');

/** Pi 不保存子调用输出。只为会话回放保留编辑统计、搜索来源和截断后的命令输出。 */
export type ProgramDetails = {
  edits?: Record<string, { path: string; stat: DiffStat }>;
  searches?: Record<string, string>;
  bashes?: Record<string, string>;
};

export const BASH_OUTPUT_LIMIT = 8 * 1024;
export const BASH_OUTPUT_TOTAL_LIMIT = 32 * 1024;

/** 提取并截断 bash 子调用输出：跳过后台启动回执，超长时保留头尾以保住末尾退出码。 */
export function bashOutputPreview(
  content: readonly { type: string; text?: string }[] | undefined,
  isError: boolean,
  details?: unknown,
  limit = BASH_OUTPUT_LIMIT,
): string | undefined {
  if (details && typeof details === 'object' && 'background' in details && details.background)
    return undefined;
  const raw = (content ?? [])
    .flatMap((block) =>
      block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
    )
    .join('\n')
    .replaceAll('\r\n', '\n')
    .replace(/\n$/, '');
  if (!raw || (!isError && raw === '(no output)')) return undefined;
  if (raw.length <= limit) return raw;
  const head = Math.floor(limit * 0.25);
  const tail = Math.max(0, limit - head);
  const omitted = raw.length - head - tail;
  return `${raw.slice(0, head)}\n…（已省略 ${omitted} 字符）…\n${raw.slice(raw.length - tail)}`;
}

export function searchSources(value: unknown) {
  const sources = webSearchSourcesSchema.safeParse(value);
  if (sources.success) return JSON.stringify(sources.data);
}

const searchInput = z.strictObject({
  query: z.string().optional(),
  server: z.string().optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

function declaration(
  tool: Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'outputSchema' | 'namespace'>,
): DiscoveryTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: { ...tool.parameters },
    outputSchema: tool.outputSchema ? { ...tool.outputSchema } : { type: 'string' },
    namespace: tool.namespace?.name,
  };
}

export async function registerProgramTools(
  api: ExtensionAPI,
  codemode: ExtensionFactory,
  active: string[],
) {
  const { searchCatalog } = await import('@earendil-works/pi-codemode/discovery');
  const { renderToolSignature, toCodemodeIdentifier } =
    await import('@earendil-works/pi-codemode/declarations');

  const description = `Run an async JavaScript body. Call await tools.name(args) using the catalog or tool_search. No Node, network or file globals. Only return, text(value), image(block) and console output reach the model. Filter large results in code. Use Promise.allSettled for independent calls. Check bash.exit_code and MCP isError. Other failures throw. Completed writes are not rolled back. Store small JSON values across successful calls with store(key, value) and load(key). Optional first line // @options: {"timeout_ms": 60000}.`;
  // Pi 的公开扩展固定登记为 codemode。在登记时改名，保留执行器和分支内的 store。
  await codemode({
    ...api,
    registerTool(tool) {
      api.registerTool({
        ...tool,
        name: 'run_code',
        label: 'run_code',
        exposure: 'model-only',
        defaultActive: true,
        description,
        // 旁问与主会话共享系统提示，后台命令等差异只写入本轮的工具声明。
        prepareLoadout({ callable, getExposure, getNamespace }) {
          const signatures: string[] = [];
          const names: string[] = [];
          const servers = new Set<string>();
          for (const tool of callable) {
            const exposure = getExposure(tool.name);
            if (exposure === 'codemode') signatures.push(renderToolSignature(declaration(tool)));
            if (exposure !== 'deferred') continue;
            const server = getNamespace(tool.name);
            if (server) servers.add(server.name);
            else names.push(tool.name);
          }
          const run_code = [
            description,
            ...signatures,
            names.length
              ? 'Other tools (use tool_search for details): ' + names.sort().join(', ')
              : '',
            servers.size
              ? 'MCP servers (use tool_search with server): ' + JSON.stringify([...servers].sort())
              : '',
          ]
            .filter(Boolean)
            .join('\n');
          return { descriptions: { run_code } };
        },
        promptGuidelines: [],
      });
    },
  });

  api.on('before_agent_start', () => {
    // 旧分支和延后连上的 MCP 可能恢复旧工具名单。
    const current = api.getActiveTools();
    if (current.length !== active.length || current.some((name) => !active.includes(name)))
      api.setActiveTools(active);
  });

  api.registerTool({
    name: 'tool_search',
    label: 'tool_search',
    exposure: 'model-only',
    description:
      'Look up a run_code tool by exact name or keywords in query. Set server to list or search one MCP server. Pass nextOffset as offset for more. Use the result inside run_code.',
    parameters: z.toJSONSchema(searchInput, { io: 'input' }) as ToolDefinition['parameters'],
    async execute(_id, input, _signal, _update, ctx) {
      const { query, server, offset = 0, limit = 6 } = searchInput.parse(input);
      const term = query?.trim();
      if (!term && !server) throw new Error('Provide a query or MCP server name.');
      const callable = new Set(ctx.tools.map((tool) => tool.name));
      const tools = api
        .getAllTools()
        .filter((tool) => callable.has(tool.name) && (!server || tool.namespace?.name === server))
        .map(declaration);
      const exact = tools.find((tool) => tool.name === term);
      const matches = exact
        ? [exact]
        : term
          ? searchCatalog({ tools, namespaces: [] }, term, offset + limit + 1)
          : tools.sort((a, b) => a.name.localeCompare(b.name));
      const results = matches.slice(offset, offset + limit).map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        signature: renderToolSignature(tool),
        call: `await tools.${toCodemodeIdentifier(tool.name)}(args)`,
      }));
      const nextOffset = matches.length > offset + limit ? offset + limit : undefined;
      toolLog.debug('tool_search', {
        data: {
          server,
          hasQuery: Boolean(term),
          offset,
          limit,
          matchCount: matches.length,
          returned: results.length,
          exact: Boolean(exact),
        },
      });
      return {
        content: [{ type: 'text', text: JSON.stringify({ results, nextOffset }) }],
        details: undefined,
      };
    },
  });
}
