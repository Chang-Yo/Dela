/** Dela 对 Pi 会话的全部附加物（系统提示、skills 与工具开关）都在这里组装。 */
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { JsonValue } from '@earendil-works/pi-ai';
import { hostPorts } from '../ports';
import { browserReadSchema } from '../protocol/agent';
import { remoteBackend, remotePath } from '../remote/operations';
import { helperSession } from '../remote/helper';
import type { RemoteTarget } from '../remote/transport';
import { contextDirectories } from './context-directories';
import { getAgentInstruction } from './instruction';
import {
  builtinSkillsDirectory,
  readDisabledSkills,
  ensureBuiltinSkills,
  globalSkillDirectories,
  readDisabledSkillPaths,
} from '../capabilities/skills';
import { piAgentDir, type OpenSessionInput, type SessionContextOptions } from './pi';
import { readDisabledTools, builtinToolDefinitions } from '../capabilities/tools';
import { readWebSearchConfig, webSearch } from '../capabilities/web-search';
import { fetchWebPage } from '../capabilities/web-fetch';
import { createDocumentReader, documentInputSchema } from '../capabilities/documents';
import { remoteTools } from './remote-tools';
import { sessionTools } from './session-read';

function projectContext(projectId: string | null): string | null {
  if (projectId === null) return null;
  const project = hostPorts().projects.find(projectId);
  return `Project: ${project?.name ?? ''}\nUse project-relative paths for project files and absolute paths for external files and skill scripts.`;
}

export function sessionSkillOptions(target?: RemoteTarget): Omit<SessionContextOptions, 'cwd'> {
  ensureBuiltinSkills();
  return {
    skillPaths: target ? [] : [builtinSkillsDirectory()],
    globalSkillDirs: target ? [] : [...globalSkillDirectories(), join(piAgentDir(), 'skills')],
    disabledSkills: readDisabledSkills(),
    disabledSkillPaths: readDisabledSkillPaths(),
    noDefaultSkills: Boolean(target),
    remoteContext: target ? () => helperSession(target) : undefined,
  };
}

export function agentEnvironment() {
  return {
    async sessionOptions(
      projectId: string | null,
      cwd: string,
    ): Promise<Omit<OpenSessionInput, 'cwd' | 'file' | 'selection'>> {
      const instruction = getAgentInstruction();
      const project = projectContext(projectId);
      const remote = projectId ? hostPorts().projects.remoteOf(projectId) : null;
      const shared = [project, instruction && `User instructions:\n${instruction}`].filter(
        (part): part is string => Boolean(part),
      );
      if (remote && projectId) {
        const { target } = remote;
        return {
          appendSystemPrompt: [
            'Bash and file tools run in the remote Linux project. Use remote paths, files, and skills.',
            `Remote connection: ${remote.label} (${target.host})`,
            ...shared,
          ],
          shellPath: hostPorts().paths.bash(),
          mapToolPath: remotePath,
          ...sessionSkillOptions(target),
          disabledTools: [...readDisabledTools()],
          customTools: [
            ...webTools,
            ...sessionTools(projectId),
            ...(await remoteTools(cwd, remoteBackend(target))),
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
        appendSystemPrompt: [directoryPrompt, ...shared].filter((part): part is string =>
          Boolean(part),
        ),
        shellPath: hostPorts().paths.bash(),
        commandPrefix: scriptEnvironment,
        ...sessionSkillOptions(),
        disabledTools: [...readDisabledTools()],
        customTools: [...moduleTools(), ...webTools, documentTool(cwd), ...sessionTools(projectId)],
      };
    },
  };
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  details: undefined,
});
const json = (value: unknown) => ({ ...text(value), structuredContent: value as JsonValue });

const objectOutput = { type: 'object', additionalProperties: true } as ToolDefinition['parameters'];

function moduleTools(): ToolDefinition[] {
  return builtinToolDefinitions().map((tool) => ({
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: z.toJSONSchema(tool.schema, { io: 'input' }) as ToolDefinition['parameters'],
    outputSchema: objectOutput,
    async execute(_id, input) {
      const result = await tool.execute(input);
      const withImages = z
        .object({ images: z.array(z.object({ dataUrl: z.string() })) })
        .passthrough()
        .safeParse(result);
      if (!withImages.success) return json(result);
      const { images, ...details } = withImages.data;
      return {
        details: undefined,
        structuredContent: result as JsonValue,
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
    outputSchema: objectOutput,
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
      json(await webSearch(params.query, params.count, params.freshness)),
  },
  {
    name: 'browser_read',
    label: 'browser_read',
    exposure: 'model-only',
    description:
      'Read any open Dela browser tab, including background tabs. For questions about the current page prefer this over web_fetch and local files. Call with {} to list tabs most recently shown first. Pass the tab ID to read the rendered page. Add viewport=true for the current screen or an element ID to revisit a selection. Continue with nextOffset as offset.',
    parameters: z.toJSONSchema(browserReadSchema, { io: 'input' }) as ToolDefinition['parameters'],
    async execute(_id, params) {
      const input = browserReadSchema.parse(params);
      if (!input.tab && (input.element || input.viewport || input.offset !== undefined))
        throw new Error('请指定要读取的网页标签。');
      if (readDisabledTools().has('browser_read')) throw new Error('已关闭浏览器读取。');
      const data = await hostPorts().desktop.readBrowser(input);
      return {
        ...text(data),
        details: 'title' in data ? { title: data.title, url: data.url } : undefined,
      };
    },
  },
  {
    name: 'web_fetch',
    label: 'web_fetch',
    outputSchema: objectOutput,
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
      return json(await fetchWebPage(params.url, params.offset, deepseek));
    },
  },
];

function documentTool(cwd: string): ToolDefinition {
  const readDocument = createDocumentReader();
  return {
    name: 'read_document',
    label: 'read_document',
    exposure: 'model-only',
    description:
      'Upload a PDF, Word, PowerPoint, or Excel file to MinerU and return Markdown. Supply exactly one of path or ref. To continue, reuse the same source and pass nextOffset as offset.',
    parameters: z.toJSONSchema(documentInputSchema, {
      io: 'input',
    }) as ToolDefinition['parameters'],
    execute: async (_id, params, signal, _onUpdate, ctx) =>
      text(await readDocument(params, ctx?.cwd || cwd, signal)),
  };
}
