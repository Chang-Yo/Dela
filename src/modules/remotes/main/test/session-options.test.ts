// 远程会话必须是「七个远程工具 + 本机工具（联网/MCP）」，且不能带 dela 命令桥：工具名一旦被
// excludeTools 过滤，同名覆盖就会失效，模型会拿远端路径调用 Pi 内置工具，在 Windows 上写到本地盘。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

const state = vi.hoisted(() => ({
  remote: true,
  disabled: new Set<string>(['web_fetch', 'read']),
}));

vi.mock('electron', () => ({ app: { getPath: () => 'C:\\data' } }));
vi.mock('../../../../core/agent/remote-tools', () => ({
  remoteTools: async (_cwd: string, _backend: unknown): Promise<ToolDefinition[]> =>
    ['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep'].map((name) => ({
      name,
      label: name,
      description: `${name}（远端）`,
      parameters: { type: 'object' } as unknown as ToolDefinition['parameters'],
      execute: async () => ({ content: [], details: undefined }),
    })),
}));
vi.mock('../../../../core/capabilities/command-server', () => ({
  COMMAND_BRIDGE: 'dela() { :; }',
  startDomainBridge: () => ({ url: 'http://127.0.0.1:1', token: 'token' }),
}));
vi.mock('../../../../core/capabilities/skills', () => ({
  builtinSkillsDirectory: () => 'C:\\skills',
  ensureBuiltinSkills: () => {},
  readDisabledSkills: () => new Set<string>(),
  globalSkillDirectories: () => ['C:\\skills'],
  readDisabledSkillPaths: () => new Set<string>(),
}));
vi.mock('../../../../core/capabilities/mcp', () => ({
  mcpToolDefinitions: () => [],
  executeMcpTool: vi.fn(),
}));
vi.mock('../../../../core/capabilities/tools', () => ({
  readDisabledTools: () => state.disabled,
}));

import { agentEnvironment } from '../../../../core/agent/environment';
import { provideTestHostPorts } from '../../../../core/test/host-mock';

provideTestHostPorts({
  paths: { bash: () => 'C:\\Git\\bash.exe' },
  database: () => ({ prepare: () => ({ get: () => undefined, all: () => [] }) }) as never,
  projects: {
    find: () => ({ name: '课题', path: null }),
    local: () => [],
    remoteOf: (id) =>
      state.remote && id === 'p-remote'
        ? {
            id,
            path: '/root/proj',
            remoteId: 'r1',
            label: 'gpu',
            target: { host: 'root@10.0.0.5', keyPath: null },
          }
        : null,
  },
});

const names = (tools: ToolDefinition[]) => tools.map((tool) => tool.name).sort();

beforeEach(() => {
  state.remote = true;
  state.disabled = new Set(['web_fetch', 'read']);
});

describe('远程会话环境', () => {
  it('给七个远程工具加本机工具，且不带 dela 命令桥', async () => {
    const options = await agentEnvironment().sessionOptions('p-remote', '/root/proj');
    expect(names(options.customTools)).toEqual(
      [
        'bash',
        'edit',
        'find',
        'grep',
        'ls',
        'read',
        'session_read',
        'session_search',
        'web_fetch',
        'web_search',
        'write',
      ].sort(),
    );
    expect(options.commandPrefix).toBeUndefined();
    expect(options.mapToolPath?.('C:\\root\\proj\\notes.md')).toBe('/root/proj/notes.md');
    expect(options.appendSystemPrompt.join('\n')).toContain('Remote project directory: /root/proj');
    expect(options.appendSystemPrompt.join('\n')).not.toContain('dela help');
    // web_fetch 仍按用户设置剔除；read 是内置名，必须保留（否则同名覆盖失效）。
    expect([...options.disabledTools]).toEqual(['web_fetch']);
  });
});

describe('本地会话环境', () => {
  it('保留 dela 命令桥与内置工具，不给远程工具', async () => {
    state.remote = false;
    const options = await agentEnvironment().sessionOptions('p-local', 'E:\\proj');
    expect(names(options.customTools)).toEqual([
      'read_document',
      'session_read',
      'session_search',
      'web_fetch',
      'web_search',
    ]);
    expect(options.commandPrefix).toContain('DELA_COMMAND_URL');
  });
});
