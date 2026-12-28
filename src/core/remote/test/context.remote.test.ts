import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uploadSkillToRemote } from '../context';
import { remoteBackend } from '../operations';
import { helperSession } from '../helper';
import { probeRemote, shellQuote, type RemoteTarget } from '../transport';
import { loadPi, openPiSession } from '../../agent/pi';
import { encodeMeta } from '../../agent/session/message-meta';
import { remoteTools } from '../../agent/remote-tools';
import { reply } from '../../test/mock-model';
import { MockOpenAiServer, mockFrames } from '../../agent/test/mock-openai-server';

let localRoot: string;
const skill = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
beforeEach(() => {
  localRoot = mkdtempSync(join(tmpdir(), 'dela-context-'));
});
afterEach(() => rmSync(localRoot, { recursive: true, force: true }));
const target: RemoteTarget = {
  host: process.env.DELA_REMOTE_HOST!,
  keyPath: process.env.DELA_REMOTE_KEY ?? null,
};

describe('远端上下文发现（真机）', () => {
  const ops = remoteBackend(target);
  const root = '/tmp/dela-context-' + Date.now();
  const remoteDir = root + '/project';
  beforeAll(async () => {
    await ops.write.writeFile(remoteDir + '/AGENTS.md', '项目规则');
  }, 240_000);
  afterAll(async () => {
    await ops.bash.exec('rm -rf ' + shellQuote(root), '/', { onData: () => {} });
  }, 240_000);

  it('发现两种 HOME 技能目录', async () => {
    const { home } = await probeRemote(target);
    const name = 'dela-discovery-' + Date.now();
    const dirs = [home + '/.dela/skills/' + name, home + '/.agents/skills/' + name + '-agents'];
    try {
      for (const [i, dir] of dirs.entries()) {
        await ops.write.writeFile(
          dir + '/SKILL.md',
          skill(name + '-' + i, '共享技能', 'BODY_ONLY'),
        );
      }
      const raw = await helperSession(target).readContext(remoteDir);
      expect(
        raw.skills.filter((file) => dirs.some((dir) => file.path === dir + '/SKILL.md')),
      ).toHaveLength(2);
    } finally {
      await ops.bash.exec('rm -rf ' + dirs.map(shellQuote).join(' '), '/', { onData: () => {} });
    }
  }, 240_000);

  it('上传本地技能：逐字节一致、进 git status、同名要确认', async () => {
    const read = async (path: string) => {
      const chunks: Buffer[] = [];
      const result = await ops.bash.exec(`cat ${shellQuote(path)}`, '/', {
        onData: (chunk) => chunks.push(chunk),
      });
      expect(result.exitCode, path).toBe(0);
      return Buffer.concat(chunks);
    };
    const local = join(localRoot, 'lint');
    mkdirSync(join(local, 'scripts'), { recursive: true });
    writeFileSync(join(local, 'SKILL.md'), skill('lint', '本地技能', 'LINT 正文'));
    writeFileSync(join(local, 'scripts/run.sh'), '#!/bin/sh\necho 远端执行\n');
    await ops.bash.exec(
      `rm -rf ${shellQuote(remoteDir)}/.agents/skills/lint && git -C ${shellQuote(remoteDir)} init -q`,
      '/',
      { onData: () => {} },
    );

    const uploaded = await uploadSkillToRemote({
      target,
      skillDir: local,
      name: 'lint',
      remoteDir,
      overwrite: false,
    });
    expect(uploaded).toEqual({ path: `${remoteDir}/.agents/skills/lint`, files: 2 });
    for (const file of ['SKILL.md', 'scripts/run.sh']) {
      expect(
        (await read(`${remoteDir}/.agents/skills/lint/${file}`)).equals(
          readFileSync(join(local, file)),
        ),
        file,
      ).toBe(true);
    }

    const status: Buffer[] = [];
    await ops.bash.exec(`git -C ${shellQuote(remoteDir)} status --porcelain -uall`, '/', {
      onData: (chunk) => status.push(chunk),
    });
    expect(Buffer.concat(status).toString('utf8')).toContain('.agents/skills/lint/SKILL.md');

    await expect(
      uploadSkillToRemote({ target, skillDir: local, name: 'lint', remoteDir, overwrite: false }),
    ).rejects.toThrow(/^远端已存在：/);
    writeFileSync(join(local, 'SKILL.md'), skill('lint', '本地技能', '改过的正文'));
    await uploadSkillToRemote({
      target,
      skillDir: local,
      name: 'lint',
      remoteDir,
      overwrite: true,
    });
    expect((await read(`${remoteDir}/.agents/skills/lint/SKILL.md`)).toString('utf8')).toContain(
      '改过的正文',
    );
  }, 240_000);

  it('已有会话每轮读取远端变化，技能正文按需读，发现失败阻止刷新', async () => {
    const cwd = root + '/refresh';
    const skillDir = cwd + '/.agents/skills/refresh-test';
    await ops.write.writeFile(cwd + '/AGENTS.md', 'INITIAL_RULE');
    const server = await MockOpenAiServer.start();
    const pi = await loadPi();
    const { session, refreshContext } = await openPiSession({
      cwd,
      inMemory: pi.SessionManager.inMemory(cwd),
      selection: {
        provider: {
          id: 'remote-context-refresh',
          name: 'mock',
          baseUrl: server.baseUrl,
          apiKey: 'test-only',
          models: ['mock-model'],
          piProvider: null,
          enabled: true,
        },
        model: 'mock-model',
        effort: null,
      },
      appendSystemPrompt: [],
      customTools: await remoteTools(cwd, ops),
      shellPath: 'bash',
      skillPaths: [],
      noDefaultSkills: true,
      globalSkillDirs: [],
      disabledSkills: new Set(),
      disabledTools: [],
      remoteContext: () => helperSession(target),
    });
    const turn = async () => {
      await refreshContext();
      server.enqueue(reply('已收到'));
      await session.prompt('继续处理');
      return session.agent.state.systemPrompt;
    };
    try {
      await turn();
      await ops.write.writeFile(
        skillDir + '/SKILL.md',
        skill('refresh-test', 'FIRST_REMOTE_SKILL', 'BODY_ON_DEMAND'),
      );
      await ops.write.writeFile(cwd + '/AGENTS.md', 'FIRST_REMOTE_RULE');
      expect(await turn()).toContain('FIRST_REMOTE_SKILL');
      expect(session.agent.state.systemPrompt).toContain('FIRST_REMOTE_RULE');
      await ops.write.writeFile(
        skillDir + '/SKILL.md',
        skill('refresh-test', 'SECOND_REMOTE_SKILL', 'BODY_ON_DEMAND'),
      );
      await ops.write.writeFile(cwd + '/AGENTS.md', 'SECOND_REMOTE_RULE');
      const changed = await turn();
      expect(changed).toContain('SECOND_REMOTE_SKILL');
      expect(changed).toContain('SECOND_REMOTE_RULE');
      expect(changed).not.toContain('FIRST_REMOTE_SKILL');
      expect(changed).not.toContain('FIRST_REMOTE_RULE');
      expect(changed).not.toContain('BODY_ON_DEMAND');
      expect(JSON.stringify(server.requests.at(-1)!.body)).toContain('SECOND_REMOTE_RULE');

      await refreshContext();
      server.enqueue({
        kind: 'sse',
        frames: [
          mockFrames.toolCallDelta({
            index: 0,
            id: 'read-skill',
            name: 'read_skills',
            arguments: JSON.stringify({ names: ['refresh-test'] }),
          }),
          mockFrames.finishFrame('tool_calls'),
        ],
      });
      server.enqueue(reply('技能已读取'));
      await session.prompt('读取技能');
      expect(JSON.stringify(server.requests.at(-1)!.body)).toContain('BODY_ON_DEMAND');

      await ops.write.writeFile(
        skillDir + '/SKILL.md',
        skill('refresh-test', 'SECOND_REMOTE_SKILL', 'EXPLICIT_REMOTE_BODY'),
      );
      await refreshContext();
      server.enqueue(reply('已使用指定技能'));
      const body = '请使用 “skill:refresh-test”';
      const meta = encodeMeta({
        turnId: 'explicit',
        body,
        capabilities: [{ kind: 'skill', name: 'refresh-test' }],
      });
      await session.prompt(meta + body);
      expect(JSON.stringify(server.requests.at(-1)!.body)).toContain('EXPLICIT_REMOTE_BODY');
      expect(session.agent.state.systemPrompt).not.toContain('EXPLICIT_REMOTE_BODY');

      await ops.bash.exec(
        'rm -rf ' + shellQuote(skillDir) + ' ' + shellQuote(cwd + '/AGENTS.md'),
        '/',
        { onData: () => {} },
      );
      const removed = await turn();
      expect(removed).not.toContain('SECOND_REMOTE_SKILL');
      expect(removed).not.toContain('SECOND_REMOTE_RULE');
      expect(session.messages.filter((message) => message.role === 'user')).toHaveLength(6);
      await ops.bash.exec(
        'rmdir ' +
          shellQuote(cwd + '/.agents/skills') +
          ' ' +
          shellQuote(cwd + '/.agents') +
          ' ' +
          shellQuote(cwd),
        '/',
        { onData: () => {} },
      );
      await expect(refreshContext()).rejects.toThrow();
    } finally {
      session.dispose();
      await server.close();
    }
  }, 240_000);
});
