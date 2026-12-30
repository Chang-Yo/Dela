import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import type { SkillView } from '../protocol/capabilities';
import { discoverProjectSkills } from './discovery';
import { hostPorts } from '../ports';

const SKILL_ENTRY_FILE = 'SKILL.md';

// 旧版在 ~/.dela/skills 下占用的目录。只按安装位置识别，不按技能声明的名字过滤用户目录和项目。
const retiredBuiltinDirs = new Set([
  'academics',
  'canvas',
  'classroom',
  'curriculum',
  'document-reading',
  'jcourse',
  'mail',
  'shuiyuan',
  'todo',
]);

export function delaSkillsDirectory(): string {
  return join(hostPorts().paths.home(), '.dela', 'skills');
}

export function globalSkillDirectories(): string[] {
  return [delaSkillsDirectory(), join(hostPorts().paths.home(), '.agents', 'skills')];
}

function plainDirectory(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory();
}

function hasLegacyFiles(dir: string, name: string) {
  if (lstatSync(join(dir, SKILL_ENTRY_FILE), { throwIfNoEntry: false })?.isFile()) return true;
  const scripts = join(dir, 'scripts');
  const entry = name === 'document-reading' ? 'read.py' : 'run.cjs';
  return (
    plainDirectory(scripts) && lstatSync(join(scripts, entry), { throwIfNoEntry: false })?.isFile()
  );
}

export async function cleanupLegacySkills(): Promise<string[]> {
  const root = delaSkillsDirectory();
  const failures: string[] = [];
  try {
    if (!plainDirectory(dirname(root)) || !plainDirectory(root)) return [];
    for (const name of readdirSync(root)) {
      if (!retiredBuiltinDirs.has(name)) continue;
      try {
        const dir = join(root, name);
        if (!plainDirectory(dir) || !hasLegacyFiles(dir, name)) continue;
        await hostPorts().desktop.trash(dir);
      } catch {
        failures.push(`无法核对或回收旧版技能 ${name}`);
      }
    }
  } catch {
    failures.push('无法检查旧版内置技能目录');
  }
  return failures;
}

export function delaSkillPaths(): string[] {
  const root = delaSkillsDirectory();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => !retiredBuiltinDirs.has(entry.name))
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink() || entry.name.endsWith('.md'))
    .map((entry) => join(root, entry.name));
}

function description(path: string): string {
  const match = /^description:\s*(.*)$/m.exec(readFileSync(path, 'utf8'));
  return match?.[1]?.trim() ?? '';
}

export function readDisabledSkills(): Set<string> {
  const row = hostPorts()
    .database()
    .prepare("SELECT value FROM workspace_settings WHERE key='skills-disabled'")
    .get() as { value: string } | undefined;
  const parsed = z.array(z.string()).safeParse(row ? JSON.parse(row.value) : []);
  return new Set(parsed.success ? parsed.data : []);
}

const DISABLED_PATHS_KEY = 'skills-disabled-paths';

export function readDisabledSkillPaths(): Set<string> {
  try {
    const row = hostPorts()
      .database()
      .prepare('SELECT value FROM workspace_settings WHERE key=?')
      .get(DISABLED_PATHS_KEY) as { value: string } | undefined;
    const paths = z.array(z.string()).parse(JSON.parse(row?.value ?? '[]'));
    return new Set(paths.map((path) => resolve(path)));
  } catch {
    return new Set();
  }
}

function globalSkills(): SkillView[] {
  const disabled = readDisabledSkills();
  const skills: SkillView[] = [];
  const seen = new Set<string>();
  for (const directory of globalSkillDirectories()) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (directory === delaSkillsDirectory() && retiredBuiltinDirs.has(entry.name)) continue;
      const path = join(directory, entry.name, SKILL_ENTRY_FILE);
      if (!entry.isDirectory() || seen.has(entry.name) || !existsSync(path)) continue;
      seen.add(entry.name);
      skills.push({
        id: path,
        name: entry.name,
        description: description(path),
        enabled: !disabled.has(entry.name),
        path,
        origin: 'user',
      });
    }
  }
  return skills;
}

/** 每个本地项目里 Pi 会加载的项目级 Skill。远程项目的 Skill 在打开会话时从远端镜像，不在这里列。 */
async function projectSkills(disabledPaths: Set<string>): Promise<SkillView[]> {
  const projects = hostPorts().projects.local();
  const lists = await Promise.all(
    projects
      .filter((project) => existsSync(project.path))
      .map(async (project) =>
        (await discoverProjectSkills(project.path)).map((skill) => ({
          id: skill.path,
          name: skill.name,
          description: skill.description,
          path: skill.path,
          origin: 'project' as const,
          group: { id: project.id, label: project.name },
          enabled: !disabledPaths.has(skill.path),
        })),
      ),
  );
  return lists.flat();
}

export async function listSkills(): Promise<SkillView[]> {
  return [...globalSkills(), ...(await projectSkills(readDisabledSkillPaths()))];
}

export async function setGlobalSkillEnabled(name: string, enabled: boolean): Promise<void> {
  const disabled = readDisabledSkills();
  if (enabled) disabled.delete(name);
  else disabled.add(name);
  hostPorts()
    .database()
    .prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('skills-disabled', ?)")
    .run(JSON.stringify([...disabled]));
}

export async function setSkillEnabled(id: string, enabled: boolean): Promise<SkillView[]> {
  const skill = await findSkill(id);
  if (skill.origin === 'project') {
    const disabled = readDisabledSkillPaths();
    if (enabled) disabled.delete(skill.path);
    else disabled.add(skill.path);
    hostPorts()
      .database()
      .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
      .run(DISABLED_PATHS_KEY, JSON.stringify([...disabled]));
  } else await setGlobalSkillEnabled(skill.name, enabled);
  return listSkills();
}

/** 按清单解析再读文件：渲染端传来的 id 必须是清单里的某一项，主进程不读清单外的路径。 */
export async function findSkill(id: string): Promise<SkillView> {
  const skill = (await listSkills()).find((item) => item.id === id);
  if (!skill) throw new Error('Skill 不存在或已被移除');
  return skill;
}

export async function readSkill(id: string): Promise<string> {
  return readFileSync((await findSkill(id)).path, 'utf8');
}

export async function revealSkill(id: string): Promise<void> {
  hostPorts().desktop.reveal((await findSkill(id)).path);
}
