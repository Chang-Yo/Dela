// 用真实 Pi 验证远端工具和 Skills 接线，模型和 SSH 使用本地模拟。
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolveLocal } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root, isPackaged: false } }));

import { openPiSession, piAgentDir } from '../../../../core/agent/pi';
import { MockOpenAiServer } from '../../../../core/agent/test/mock-openai-server';
import { reply, toolCall } from '../../../../core/test/mock-model';
import { remoteTools } from '../../../../core/agent/remote-tools';
import { remoteBackend } from '../../../../core/remote/operations';
import type { StoredLlmProvider } from '../../../../core/agent/llm-config';
import { provideTestHostPorts } from '../../../../core/test/host-mock';

const remotePath = '/root/proj';
const provider: StoredLlmProvider = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '测试',
  baseUrl: 'https://example.invalid/v1',
  apiKey: 'test',
  models: ['test-model'],
  piProvider: null,
  enabled: true,
};

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-remote-session-'));
  provideTestHostPorts({ paths: { userData: () => state.root, home: () => state.root } });
});
afterEach(() => rmSync(state.root, { force: true, recursive: true }));

describe('远程会话接线', () => {
  it('程序读文件和按需读取技能都只访问远端', async ({ onTestFinished }) => {
    const server = await MockOpenAiServer.start();
    onTestFinished(() => server.close());
    const backend = remoteBackend({ host: 'root@127.0.0.1', keyPath: null });
    backend.read.access = vi.fn(async () => {});
    backend.read.readFile = vi.fn(async () => Buffer.from('REMOTE_TEXT'));
    const path = '/root/proj/.agents/skills/review/SKILL.md';
    const content = '---\nname: review\ndescription: review skill\n---\n';
    const readFile = vi.fn(async () => Buffer.from(content + 'REMOTE_SKILL'));
    const { session, refreshContext } = await openPiSession({
      cwd: remotePath,
      selection: {
        provider: { ...provider, baseUrl: server.baseUrl },
        model: 'test-model',
        effort: null,
      },
      appendSystemPrompt: [],
      customTools: await remoteTools(remotePath, backend),
      shellPath: 'bash',
      noDefaultSkills: true,
      skillPaths: [],
      globalSkillDirs: [],
      remoteContext: () => ({
        readFile,
        readContext: async () => ({ agentsFiles: [], skills: [{ path, content }] }),
      }),
      disabledSkills: new Set(),
      disabledTools: ['grep'],
    });
    onTestFinished(() => session.dispose());
    await refreshContext();
    expect(readFile).not.toHaveBeenCalled();
    server.enqueue(toolCall('read_skills', { names: ['review'] }));
    server.enqueue(
      toolCall('run_code', {
        code: `
      const note = await tools.read({path:'note.txt'});
      return [note,ALL_TOOLS.some(t=>t.name==='grep')];
    `,
      }),
    );
    server.enqueue(reply('读完了'));
    await session.prompt('读远端');
    expect(readFile).toHaveBeenCalledWith(path);
    expect(backend.read.readFile).toHaveBeenCalledOnce();
    expect(JSON.stringify(server.requests[0]?.body)).not.toContain('REMOTE_SKILL');
    const results = session.messages.filter((m) => m.role === 'toolResult');
    expect(JSON.stringify(results[0]!.content)).toContain('REMOTE_SKILL');
    expect(results[1]).toMatchObject({
      isError: false,
      nestedCalls: { calls: [{ name: 'read', status: 'ok' }] },
    });
    expect(JSON.stringify(results[1]?.content)).toContain('REMOTE_TEXT');
    expect(JSON.stringify(results[1]?.content)).toContain('false');
  });

  it('cwd 用远端路径建会话，七个工具是 Dela 的远程版本且不在本地建目录', async () => {
    const directory = join(piAgentDir(), 'skills', 'sample');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'SKILL.md'),
      '---\nname: sample\ndescription: test\n---\nSkill body',
    );
    writeFileSync(join(piAgentDir(), 'AGENTS.md'), '本机全局规则');
    const { session, refreshContext } = await openPiSession({
      cwd: remotePath,
      selection: { provider, model: 'test-model', effort: null },
      appendSystemPrompt: ['远端项目 /root/proj'],
      customTools: await remoteTools(
        remotePath,
        remoteBackend({ host: 'root@127.0.0.1', keyPath: null }),
      ),
      shellPath: 'C:\\Program Files\\Git\\bin\\bash.exe',
      noDefaultSkills: true,
      skillPaths: [],
      globalSkillDirs: [],
      remoteContext: () => ({
        readFile: vi.fn(),
        readContext: async () => ({
          agentsFiles: [{ path: '/root/proj/AGENTS.md', content: '远端规则' }],
          skills: [
            {
              path: '/root/proj/.agents/skills/sample/SKILL.md',
              content:
                '---\nname: sample\ndescription: |\n  first line\n  second line\ndisable-model-invocation: true\n---\n',
            },
            {
              path: '/root/.dela/skills/sample/SKILL.md',
              content: '---\nname: sample\ndescription: duplicate\n---\n',
            },
            {
              path: '/root/proj/.agents/skills/disabled/SKILL.md',
              content: '---\nname: disabled\ndescription: disabled skill\n---\n',
            },
            {
              path: '/root/proj/.agents/skills/empty/SKILL.md',
              content: '---\nname: empty\n---\n',
            },
          ],
        }),
      }),
      disabledSkills: new Set(['disabled']),
      disabledTools: [],
    });
    await refreshContext();
    const tools = session.getAllTools();
    for (const name of ['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep']) {
      expect(
        tools.find((tool) => tool.name === name),
        name,
      ).toMatchObject({
        sourceInfo: { source: 'sdk' },
        exposure: 'codemode',
      });
    }
    expect(session.getActiveToolNames().sort()).toEqual(['read_skills', 'run_code', 'tool_search']);
    expect(existsSync(resolveLocal(remotePath))).toBe(false);
    expect(session.resourceLoader.getSkills().skills.map((skill) => skill.filePath)).toEqual([
      '/root/proj/.agents/skills/sample/SKILL.md',
    ]);
    expect(session.resourceLoader.getSkills().skills[0]).toMatchObject({
      description: 'first line\nsecond line\n',
      disableModelInvocation: true,
    });
    expect(session.resourceLoader.getAgentsFiles().agentsFiles).toEqual(
      expect.arrayContaining([
        { path: join(piAgentDir(), 'AGENTS.md'), content: '本机全局规则' },
        { path: '/root/proj/AGENTS.md', content: '远端规则' },
      ]),
    );
    await session.dispose();
  }, 60_000);
});
