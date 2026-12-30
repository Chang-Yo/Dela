import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const home = mkdtempSync(join(tmpdir(), 'dela-skills-'));
// 项目放在 home 之外：Pi 沿项目目录向上找 .agents/skills，不能撞上测试里的本机目录。
const projects = mkdtempSync(join(tmpdir(), 'dela-skill-projects-'));
let database: DatabaseSync;
const localProjects: { id: string; name: string; path: string }[] = [];
const projectPort = { find: () => null, local: () => localProjects, remoteOf: () => null };
vi.mock('electron', () => ({ app: { getPath: () => home }, shell: {} }));

import { provideTestHostPorts } from '../../test/host-mock';
import { hostPorts } from '../../ports';
import {
  cleanupLegacySkills,
  delaSkillPaths,
  listSkills,
  readDisabledSkillPaths,
  readDisabledSkills,
  setSkillEnabled,
} from '../skills';

function writeSkill(dir: string, name: string) {
  const path = join(dir, name, 'SKILL.md');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `---\nname: ${name}\ndescription: ${name} skill\n---\n\nbody\n`);
  return path;
}

function addProject(id: string, name: string) {
  const path = join(projects, name);
  mkdirSync(path, { recursive: true });
  localProjects.push({ id, name, path });
  return path;
}

const byName = async (name: string) => (await listSkills()).filter((skill) => skill.name === name);

beforeEach(() => {
  provideTestHostPorts({
    paths: { userData: () => home, home: () => home },
    database: () => database as never,
    projects: projectPort,
  });
  database = new DatabaseSync(':memory:');
  localProjects.length = 0;
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});
afterAll(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(projects, { recursive: true, force: true });
});

describe('分组', () => {
  it('按项目列出 .agents/skills，同名 Skill 各自开关、不碰全局名单', async () => {
    const alpha = addProject('p-alpha', 'alpha');
    const beta = addProject('p-beta', 'beta');
    const alphaLint = writeSkill(join(alpha, '.agents', 'skills'), 'lint');
    writeSkill(join(beta, '.agents', 'skills'), 'lint');
    writeSkill(join(beta, '.agents', 'skills'), 'deploy');
    writeSkill(join(beta, '.pi', 'skills'), 'legacy');
    writeSkill(join(beta, '.agent', 'skills'), 'typo');

    const lint = await byName('lint');
    expect(lint.map((skill) => [skill.origin, skill.group?.label])).toEqual([
      ['project', 'alpha'],
      ['project', 'beta'],
    ]);
    expect((await byName('deploy'))[0]?.group).toEqual({ id: 'p-beta', label: 'beta' });
    expect([...(await byName('legacy')), ...(await byName('typo'))]).toEqual([]);

    await setSkillEnabled(lint[0]!.id, false);
    const after = await byName('lint');
    expect(after.map((skill) => skill.enabled)).toEqual([false, true]);
    expect([...readDisabledSkillPaths()]).toEqual([alphaLint]);
    expect(readDisabledSkills().has('lint')).toBe(false);
  });

  it('只认清单里的 id，不接受任意路径', async () => {
    await expect(setSkillEnabled(join(home, 'elsewhere', 'SKILL.md'), false)).rejects.toThrow(
      'Skill 不存在',
    );
  });
});

describe('旧版内置技能升级', () => {
  let profile: string;
  let root: string;
  let recycled: string;

  beforeEach(() => {
    profile = mkdtempSync(join(home, 'profile-'));
    root = join(profile, '.dela', 'skills');
    recycled = join(profile, 'recycled');
    mkdirSync(recycled);
    const trash = vi.fn(async (path: string) => {
      expect(dirname(path)).toBe(root);
      renameSync(path, join(recycled, basename(path)));
    });
    provideTestHostPorts({
      paths: { home: () => profile },
      database: () => database as never,
      projects: projectPort,
      desktop: { ...hostPorts().desktop, trash },
    });
  });

  it('移走历代内置技能和改过的副本，不把它们转成用户技能', async () => {
    const names = [
      'academics',
      'canvas',
      'classroom',
      'curriculum',
      'document-reading',
      'jcourse',
      'mail',
      'shuiyuan',
      'todo',
    ];
    for (const name of names) writeSkill(root, name);
    const canvas = join(root, 'canvas');
    mkdirSync(join(canvas, 'scripts'));
    writeFileSync(join(canvas, 'SKILL.md'), '用户重写的说明');
    writeFileSync(join(canvas, 'scripts', 'run.cjs'), '用户修改过的脚本');
    writeFileSync(join(canvas, 'notes.md'), '用户附加的文件');

    expect(delaSkillPaths()).toEqual([]);
    expect(await listSkills()).toEqual([]);
    expect(await cleanupLegacySkills()).toEqual([]);
    expect(readdirSync(root)).toEqual([]);
    expect(readdirSync(recycled).sort()).toEqual(names);
    expect(readFileSync(join(recycled, 'canvas', 'notes.md'), 'utf8')).toBe('用户附加的文件');
    renameSync(join(recycled, 'canvas'), canvas);
    expect(delaSkillPaths()).toEqual([]);
    expect(await byName('canvas')).toEqual([]);
  });

  it('只处理旧安装位置，保留其他用户技能和项目中的同名技能', async () => {
    writeSkill(root, 'canvas');
    const custom = writeSkill(root, 'my-canvas');
    const global = writeSkill(join(profile, '.agents', 'skills'), 'canvas');
    const project = writeSkill(join(addProject('p', 'course'), '.agents', 'skills'), 'canvas');
    const notes = join(root, 'mail', 'notes.md');
    mkdirSync(dirname(notes));
    writeFileSync(notes, '普通文件');

    expect(await cleanupLegacySkills()).toEqual([]);
    expect(delaSkillPaths()).toEqual([dirname(custom)]);
    expect((await byName('canvas')).map((skill) => skill.path)).toEqual([global, project]);
    expect(readFileSync(notes, 'utf8')).toBe('普通文件');
    expect(hostPorts().desktop.trash).toHaveBeenCalledExactlyOnceWith(join(root, 'canvas'));
  });

  it('清理只剩脚本的旧版目录，重复执行不再回收', async () => {
    for (const [name, script] of [
      ['canvas', 'run.cjs'],
      ['document-reading', 'read.py'],
    ] as const) {
      const dir = join(root, name, 'scripts');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, script), 'modified');
    }
    expect(await cleanupLegacySkills()).toEqual([]);
    expect(await cleanupLegacySkills()).toEqual([]);
    expect(readdirSync(recycled).sort()).toEqual(['canvas', 'document-reading']);
    expect(hostPorts().desktop.trash).toHaveBeenCalledTimes(2);
  });

  it.each(['.dela', '.dela/skills', '.dela/skills/canvas', '.dela/skills/canvas/scripts'])(
    '不穿过目录链接 %s',
    async (relative) => {
      const file = join(root, 'canvas', 'scripts', 'run.cjs');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '外部目录');
      const source = join(profile, relative);
      const target = join(profile, 'linked');
      renameSync(source, target);
      symlinkSync(target, source, 'junction');
      expect(await cleanupLegacySkills()).toEqual([]);
      expect(hostPorts().desktop.trash).not.toHaveBeenCalled();
      expect(readFileSync(file, 'utf8')).toBe('外部目录');
      expect(delaSkillPaths()).toEqual([]);
    },
  );

  it('回收失败时继续处理其他技能，失败项始终不加载并允许重试', async () => {
    writeSkill(root, 'canvas');
    writeSkill(root, 'todo');
    vi.mocked(hostPorts().desktop.trash).mockRejectedValueOnce(new Error('locked'));
    expect(await cleanupLegacySkills()).toHaveLength(1);
    expect(readdirSync(root)).toHaveLength(1);
    expect(delaSkillPaths()).toEqual([]);
    expect(await listSkills()).toEqual([]);
    expect(await cleanupLegacySkills()).toEqual([]);
    expect(readdirSync(root)).toEqual([]);
    expect(hostPorts().desktop.trash).toHaveBeenCalledTimes(3);
  });
});
