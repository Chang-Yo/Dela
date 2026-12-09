/** Dela 对 Pi 会话的全部附加物（系统提示、skills、MCP 与工具开关）都在这里组装。 */
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { hostPorts } from '../ports';
import { remoteBackend, remotePath } from '../remote/operations';
import { helperSession } from '../remote/helper';
import { contextDirectories } from './context-directories';
import { getAgentInstruction } from './instruction';
import {
  builtinSkillsDirectory,
  readDisabledSkills,
  ensureBuiltinSkills,
  globalSkillDirectories,
  readDisabledSkillPaths,
} from '../capabilities/skills';
import { piAgentDir, type OpenSessionInput } from './pi';
import { mcpToolDefinitions, executeMcpTool } from '../capabilities/mcp';
import { readDisabledTools, builtinToolDefinitions } from '../capabilities/tools';
import { readWebSearchConfig, webSearch } from '../capabilities/web-search';
import { fetchWebPage } from '../capabilities/web-fetch';
import { readDocument } from '../capabilities/documents';
import { remoteTools } from './remote-tools';
import { sessionTools } from './session-read';
import remotePrompt from './prompts/remote.md?raw';

function projectContext(projectId: string | null, cwd: string): string | null {
  if (projectId === null) return null;
  const project = hostPorts().projects.find(projectId);
  return `Current project: ${project?.name ?? ''}\nProject directory: ${cwd}\nResolve relative paths from this directory. Keep project edits within it.`;
}

/** 内置工具名：远程会话用同名自定义工具覆盖它们，所以绝不能进 excludeTools（会被一起过滤掉）。 */
const BUILTIN_TOOL_NAMES = ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls'];

export function agentEnvironment() {
  return {
    async sessionOptions(
      projectId: string | null,
      cwd: string,
    ): Promise<Omit<OpenSessionInput, 'cwd' | 'file' | 'selection'>> {
      const instruction = getAgentInstruction();
      const project = projectContext(projectId, cwd);
      ensureBuiltinSkills();
      const remote = projectId ? hostPorts().projects.remoteOf(projectId) : null;
      const shared = [
        project,
        instruction && `Additional user instructions:\n${instruction}`,
      ].filter((part): part is string => Boolean(part));
      const disabledSkillPaths = readDisabledSkillPaths();
      if (remote && projectId) {
        const { target } = remote;
        return {
          appendSystemPrompt: [
            remotePrompt,
            `Remote connection: ${remote.label} (${target.host})\nRemote project directory: ${cwd}`,
            ...shared,
          ],
          shellPath: hostPorts().paths.bash(),
          mapToolPath: remotePath,
          noDefaultSkills: true,
          skillPaths: [],
          globalSkillDirs: [],
          loadRemoteContext: () => helperSession(target).readContext(cwd),
          disabledSkills: readDisabledSkills(),
          disabledTools: [...readDisabledTools()].filter(
            (name) => !BUILTIN_TOOL_NAMES.includes(name),
          ),
          customTools: [
            // read_document 依赖本机文件，接通远端资源读取前不在远端会话注册。
            ...webTools.filter((tool) => tool.name !== 'read_document'),
            ...mcpTools(),
            ...sessionTools(projectId),
            ...(await remoteTools(cwd, remoteBackend(target))),
          ],
          disabledSkillPaths,
        };
      }
      const scriptEnvironment = Object.entries({
        DELA_EXECUTABLE: process.execPath,
        DELA_USER_DATA: hostPorts().paths.userData(),
        DELA_STORAGE: hostPorts().paths.storage(),
        NODE_PATH: hostPorts().paths.bundled('node-modules'),
      })
        .map(([key, value]) => `export ${key}='${value.replaceAll("'", "'\\''")}'`)
        .join('\n');
      const directories = projectId === null ? contextDirectories() : [];
      const directoryPrompt = directories.length
        ? [
            'Additional directories (use absolute paths):',
            ...directories.map((item) => `- ${item.label}: ${item.directory()}`),
          ].join('\n')
        : null;
      return {
        appendSystemPrompt: [directoryPrompt, ...shared].filter((part): part is string =>
          Boolean(part),
        ),
        shellPath: hostPorts().paths.bash(),
        commandPrefix: scriptEnvironment,
        skillPaths: [builtinSkillsDirectory()],
        globalSkillDirs: [...globalSkillDirectories(), join(piAgentDir(), 'skills')],
        disabledSkills: readDisabledSkills(),
        disabledTools: [...readDisabledTools()],
        customTools: [...moduleTools(), ...webTools, ...mcpTools(), ...sessionTools(projectId)],
        disabledSkillPaths,
      };
    },
  };
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  details: undefined,
});

function moduleTools(): ToolDefinition[] {
  return builtinToolDefinitions().map((tool) => ({
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: z.toJSONSchema(tool.schema, { io: 'input' }) as ToolDefinition['parameters'],
    async execute(_id, input) {
      const result = await tool.execute(input);
      const withImages = z
        .object({ images: z.array(z.object({ dataUrl: z.string() })) })
        .passthrough()
        .safeParse(result);
      if (!withImages.success) return text(result);
      const { images, ...details } = withImages.data;
      return {
        ...text(details),
        content: [
          ...text(details).content,
          ...images.flatMap(({ dataUrl }) => {
            const match = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
            return match ? [{ type: 'image' as const, mimeType: match[1]!, data: match[2]! }] : [];
          }),
        ],
      };
    },
  }));
}

const webTools: ToolDefinition[] = [
  {
    name: 'web_search',
    label: 'web_search',
    description:
      'Search the web using the selected provider. Only Brave supports freshness: pd (day), pw (week), pm (month), py (year).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        count: { type: 'integer', minimum: 1, maximum: 10 },
        freshness: { type: 'string' },
      },
      required: ['query'],
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { query: string; count?: number; freshness?: string }) =>
      text(await webSearch(params.query, params.count, params.freshness)),
  },
  {
    name: 'web_fetch',
    label: 'web_fetch',
    description: 'Read a web page as Markdown. Pass nextOffset as offset to continue.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['url'],
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { url: string; offset?: number }) => {
      const config = readWebSearchConfig();
      const deepseek =
        config?.provider === 'deepseek' && config.useForFetch
          ? { apiKey: config.apiKey }
          : undefined;
      return text(await fetchWebPage(params.url, params.offset, deepseek));
    },
  },
  {
    name: 'read_document',
    label: 'read_document',
    description:
      'Upload a local PDF, Word, PowerPoint, or Excel file to MinerU and return Markdown. Pass nextOffset as offset to continue from the local cache.',
    parameters: {
      type: 'object',
      properties: {
        ref: {
          type: 'object',
          description:
            'Reference to a local file, attachment, or registered resource. Pass an existing ref unchanged.',
        },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['ref'],
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params, signal) => text(await readDocument(params, signal)),
  },
];

function mcpTools(): ToolDefinition[] {
  return mcpToolDefinitions().map(({ function: definition }) => ({
    name: definition.name,
    label: definition.name,
    description: definition.description,
    parameters: definition.parameters as ToolDefinition['parameters'],
    async execute(_id, params) {
      const result = await executeMcpTool(definition.name, params);
      if (!result.ok)
        return {
          content: [{ type: 'text', text: result.error?.message ?? 'MCP call failed.' }],
          details: undefined,
          isError: true,
        };
      const {
        text,
        images = [],
        structured,
      } = result.result as {
        text: string;
        images?: { dataUrl: string }[];
        structured?: unknown;
      };
      return {
        content: [
          {
            type: 'text',
            text: structured ? `${text}\n${JSON.stringify(structured)}` : text,
          },
          ...images.flatMap(({ dataUrl }) => {
            const match = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
            return match
              ? [
                  {
                    type: 'image' as const,
                    mimeType: match[1]!,
                    data: match[2]!,
                  },
                ]
              : [];
          }),
        ],
        details: undefined,
      };
    },
  }));
}
