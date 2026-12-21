/** 远端工具复用 Pi 定义；ls 用一次清单驱动 Pi 格式化，grep 由 helper 执行。 */
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { RemoteBackend } from '@dela-agent/platform/remote/operations';
import { remotePath } from '@dela-agent/platform/remote/operations';
import { loadPi, toolFilePath } from './pi';

const GREP_MAX_LINE_LENGTH = 500;

/** Pi 工具的参数类型不变，注册时收窄为统一类型；运行时对象保持原样。 */
const asTool = (definition: unknown): ToolDefinition => definition as ToolDefinition;

export async function remoteGrepTool(cwd: string, backend: RemoteBackend): Promise<ToolDefinition> {
  const pi = await loadPi();
  const base = asTool(pi.createGrepToolDefinition(cwd));
  return {
    ...base,
    execute: async (_toolCallId, rawParams, signal, _onUpdate, ctx) => {
      const params = rawParams as {
        pattern: string;
        path?: string;
        glob?: string;
        ignoreCase?: boolean;
        literal?: boolean;
        context?: number;
        limit?: number;
      };
      const result = await backend.search(
        {
          path: toolFilePath(params.path || '.', ctx.cwd || cwd, remotePath),
          pattern: params.pattern,
          glob: params.glob,
          ignoreCase: params.ignoreCase,
          literal: params.literal,
          context: params.context ? Math.max(1, Math.min(params.context, 20)) : 0,
          limit: Math.min(Math.max(params.limit ?? 100, 1), 500),
        },
        signal,
      );
      if (!result.matches.length)
        return {
          content: [{ type: 'text' as const, text: 'No matches found' }],
          details: undefined,
        };
      const output: string[] = [];
      let previous: { path: string; line: number } | null = null;
      for (const match of result.matches) {
        const before = (match.context ?? []).filter((line) => line.line < match.line);
        const after = (match.context ?? []).filter((line) => line.line > match.line);
        const first = before[0]?.line ?? match.line;
        if (previous && (previous.path !== match.path || first > previous.line + 1))
          output.push('--');
        for (const line of before) output.push(`${match.path}-${line.line}- ${line.text}`);
        output.push(
          `${match.path}:${match.line}: ${pi.truncateLine(match.text, GREP_MAX_LINE_LENGTH).text}`,
        );
        for (const line of after) output.push(`${match.path}-${line.line}- ${line.text}`);
        previous = { path: match.path, line: after.at(-1)?.line ?? match.line };
      }
      const truncated = pi.truncateHead(output.join('\n'), {
        maxLines: pi.DEFAULT_MAX_LINES,
        maxBytes: pi.DEFAULT_MAX_BYTES,
      });
      const cut = truncated.truncated || result.truncated;
      const text = cut ? `${truncated.content}\n\n[Output truncated]` : truncated.content;
      return { content: [{ type: 'text' as const, text }], details: undefined };
    },
  };
}

export async function remoteTools(cwd: string, backend: RemoteBackend): Promise<ToolDefinition[]> {
  // Pi 是纯 ESM：主进程 CJS 产物只能动态 import，不能在文件顶部静态引入。
  const pi = await loadPi();
  return [
    pi.createReadToolDefinition(cwd, { operations: backend.read }),
    pi.createWriteToolDefinition(cwd, { operations: backend.write }),
    pi.createEditToolDefinition(cwd, { operations: backend.edit }),
    pi.createBashToolDefinition(cwd, { operations: backend.bash }),
    await remoteLsTool(cwd, backend),
    pi.createFindToolDefinition(cwd, { operations: backend.find }),
    await remoteGrepTool(cwd, backend),
  ].map(asTool);
}

export async function remoteLsTool(cwd: string, backend: RemoteBackend): Promise<ToolDefinition> {
  const pi = await loadPi();
  const base = asTool(pi.createLsToolDefinition(cwd));
  return {
    ...base,
    execute: async (id, rawParams, signal, onUpdate, ctx) => {
      const params = rawParams as { path?: string; limit?: number };
      const path = toolFilePath(params.path || '.', ctx.cwd || cwd, remotePath);
      const entries = await backend.listDirectory(path, signal);
      const directories = new Map(entries.map((entry) => [entry.name, entry.directory]));
      const tool = pi.createLsToolDefinition(cwd, {
        operations: {
          exists: () => true,
          stat: (absolute) => ({
            isDirectory: () => {
              const normalized = remotePath(absolute);
              return (
                normalized === path ||
                directories.get(normalized.slice(normalized.lastIndexOf('/') + 1)) === true
              );
            },
          }),
          readdir: () => entries.map((entry) => entry.name),
        },
      });
      return tool.execute(id, { ...params, path }, signal, onUpdate, ctx);
    },
  };
}
