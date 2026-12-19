/** Dela 对 Pi 会话的全部附加物（系统提示、skills 与工具开关）都在这里组装。 */
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { BUILTIN_TOOL_NAMES } from '../harness';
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
import { readDisabledTools, builtinToolDefinitions } from '../capabilities/tools';
import { readWebSearchConfig, webSearch } from '../capabilities/web-search';
import { fetchWebPage } from '../capabilities/web-fetch';
import { readDocument } from '../capabilities/documents';
import { remoteTools } from './remote-tools';
import { sessionTools } from './session-read';

function projectContext(projectId: string | null): string | null {
  if (projectId === null) return null;
  const project = hostPorts().projects.find(projectId);
  return `Project: ${project?.name ?? ''}\nUse project-relative paths for project files and absolute paths for external files and skill scripts.`;
}

export function agentEnvironment() {
  return {
    async sessionOptions(
      projectId: string | null,
      cwd: string,
      sessionId?: string,
      sideSessionId?: string,
    ): Promise<Omit<OpenSessionInput, 'cwd' | 'file' | 'selection'>> {
      const instruction = getAgentInstruction();
      const project = projectContext(projectId);
      ensureBuiltinSkills();
      const remote = projectId ? hostPorts().projects.remoteOf(projectId) : null;
      const shared = [project, instruction && `User instructions:\n${instruction}`].filter(
        (part): part is string => Boolean(part),
      );
      const liveOptions = {
        sessionId,
        disabledSkills: readDisabledSkills(),
        disabledSkillPaths: readDisabledSkillPaths(),
        getDisabledSkills: readDisabledSkills,
        getDisabledSkillPaths: readDisabledSkillPaths,
        getDisabledTools: readDisabledTools,
      };
      if (remote && projectId) {
        const { target } = remote;
        const backend = remoteBackend(target);
        return {
          ...liveOptions,
          appendSystemPrompt: [
            'Bash and file tools run in the remote Linux project. Use remote paths, files, and skills.',
            `Remote connection: ${remote.label} (${target.host})`,
            ...shared,
          ],
          shellPath: hostPorts().paths.bash(),
          mapToolPath: remotePath,
          noDefaultSkills: true,
          skillPaths: [],
          globalSkillDirs: [],
          loadRemoteContext: () => helperSession(target).readContext(cwd),
          readRemoteSkill: async (path) => (await backend.read.readFile(path)).toString('utf8'),
          disabledTools: [...readDisabledTools()].filter(
            (name) => !BUILTIN_TOOL_NAMES.includes(name),
          ),
          customTools: [
            // read_document 依赖本机文件，接通远端资源读取前不在远端会话注册。
            ...webTools.filter((tool) => tool.name !== 'read_document'),
            ...sessionTools(projectId, sessionId, sideSessionId),
            ...(await remoteTools(cwd, backend)),
          ],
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
            'External directories:',
            ...directories.map((item) => `- ${item.label}: ${item.directory()}`),
          ].join('\n')
        : null;
      return {
        ...liveOptions,
        appendSystemPrompt: [directoryPrompt, ...shared].filter((part): part is string =>
          Boolean(part),
        ),
        shellPath: hostPorts().paths.bash(),
        commandPrefix: scriptEnvironment,
        skillPaths: [builtinSkillsDirectory()],
        globalSkillDirs: [...globalSkillDirectories(), join(piAgentDir(), 'skills')],
        disabledTools: [...readDisabledTools()],
        customTools: [
          ...moduleTools(),
          ...webTools,
          ...sessionTools(projectId, sessionId, sideSessionId),
        ],
      };
    },
  };
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  details: undefined,
});

function moduleTools(): OpenSessionInput['customTools'] {
  return builtinToolDefinitions().map((tool) => ({
    name: tool.name,
    label: tool.label,
    requiredSkill: tool.requiredSkill,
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
