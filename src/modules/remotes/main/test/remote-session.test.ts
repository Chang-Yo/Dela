// 用真实 Pi 验证远端工具和 Skills 接线，不调用模型或 SSH。
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolveLocal } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root, isPackaged: false } }));

import { openPiSession, piAgentDir } from '../../../../core/agent/pi';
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
  it('cwd 用远端路径建会话，七个工具是 Dela 的远程版本且不在本地建目录', async () => {
    const mirror = join(state.root, 'remote-skills');
    for (const directory of [join(piAgentDir(), 'skills', 'sample'), join(mirror, 'sample')]) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, 'SKILL.md'),
        '---\nname: sample\ndescription: test\n---\nSkill body',
      );
    }
    const session = await openPiSession({
      cwd: remotePath,
      selection: { provider, model: 'test-model', effort: null },
      appendSystemPrompt: ['远端项目 /root/proj'],
      customTools: await remoteTools(
        remotePath,
        remoteBackend({ host: 'root@127.0.0.1', keyPath: null }),
      ),
      shellPath: 'C:\\Program Files\\Git\\bin\\bash.exe',
      noDefaultSkills: true,
      skillPaths: [mirror],
      globalSkillDirs: [mirror],
      disabledSkills: new Set(),
      disabledTools: [],
    });
    const tools = session.getAllTools();
    for (const name of ['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep']) {
      expect(tools.find((tool) => tool.name === name)?.sourceInfo.source, name).toBe('sdk');
    }
    expect(session.getActiveToolNames()).toEqual(
      expect.arrayContaining(['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep']),
    );
    expect(existsSync(resolveLocal(remotePath))).toBe(false);
    expect(session.resourceLoader.getSkills().skills.map((skill) => skill.filePath)).toEqual([
      join(mirror, 'sample', 'SKILL.md'),
    ]);
    await session.dispose();
  }, 60_000);
});
