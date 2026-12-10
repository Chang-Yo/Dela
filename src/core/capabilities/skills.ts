// Skills 的发现、加载与注入由 Pi 完成；这里负责写入 Dela 内置 skill、给设置页列出可见 skill、维护禁用名单。
// 设置页按来处分组：内置、本机目录、每个本地项目；项目的按 SKILL.md 路径开关。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import type { SkillOrigin, SkillView } from '../protocol/capabilities';
import { discoverProjectSkills } from './discovery';
import { hostPorts } from '../ports';
export interface BuiltinSkill {
  name: string;
  settingsDescription?: string;
  files: ({ path: string; content: string } | { path: string; bundled: string })[];
}

const registeredSkills: BuiltinSkill[] = [];

export function registerBuiltinSkill(skill: BuiltinSkill): void {
  registeredSkills.push(skill);
}

function builtinSkills(): BuiltinSkill[] {
  return registeredSkills;
}

const SKILL_ENTRY_FILE = 'SKILL.md';

export function builtinSkillsDirectory(): string {
  return join(hostPorts().paths.home(), '.dela', 'skills');
}

export function globalSkillDirectories(): string[] {
  return [builtinSkillsDirectory(), join(hostPorts().paths.home(), '.agents', 'skills')];
}

let builtinEnsured = false;
/** 首次使用时同步随应用分发的内置 Skill；先比后写，避开文件被占用。 */
export function ensureBuiltinSkills(): void {
  if (builtinEnsured) return;
  for (const skill of builtinSkills())
    for (const file of skill.files) {
      const path = join(builtinSkillsDirectory(), skill.name, file.path);
      const content =
        'content' in file
          ? file.content
          : readFileSync(join(hostPorts().paths.bundled('skills'), file.bundled), 'utf8');
      if (existsSync(path) && readFileSync(path, 'utf8') === content) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, 'utf8');
    }
  builtinEnsured = true;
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
  const builtin = new Map(builtinSkills().map((skill) => [skill.name, skill]));
  for (const directory of globalSkillDirectories()) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name, SKILL_ENTRY_FILE);
      if (!entry.isDirectory() || seen.has(entry.name) || !existsSync(path)) continue;
      seen.add(entry.name);
      const origin: SkillOrigin =
        directory === builtinSkillsDirectory() && builtin.has(entry.name) ? 'builtin' : 'user';
      skills.push({
        id: path,
        name: entry.name,
        description:
          (origin === 'builtin' ? builtin.get(entry.name)?.settingsDescription : undefined) ??
          description(path),
        enabled: !disabled.has(entry.name),
        path,
        origin,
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
  ensureBuiltinSkills();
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

export function skillDirectory(skill: SkillView): string {
  return dirname(skill.path);
}
