// 全局技能按名称开关，项目技能按文件路径开关。
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import type { SkillOrigin, SkillView } from '@dela-agent/platform/protocol/capabilities';
import { piAgentDir } from '../agent/pi';
import { discoverProjectSkills, discoverSkills } from './discovery';
import { normalizeSkillKey } from '../harness/token-estimate';
import { hostPorts } from '@dela-agent/platform/ports';
export interface BuiltinSkill {
  name: string;
  settingsDescription?: string;
  available?(): boolean;
  files: ({ path: string; content: string } | { path: string; bundled: string })[];
}

const registeredSkills: BuiltinSkill[] = [];

export function registerBuiltinSkill(skill: BuiltinSkill): void {
  registeredSkills.push(skill);
}

const appSkills = new Map<string, { signal: AbortSignal; app: { id: string; label: string } }>();
export function registerAppSkill(
  directory: string,
  signal: AbortSignal,
  app: { id: string; label: string },
) {
  const path = resolve(directory);
  if (signal.aborted) throw new Error('应用已停用');
  appSkills.set(path, { signal, app });
  signal.addEventListener(
    'abort',
    () => {
      if (appSkills.get(path)?.signal === signal) appSkills.delete(path);
    },
    { once: true },
  );
}
export function appSkillDirectories() {
  return [...appSkills.keys()];
}
export function appSkillOwner(filePath: string) {
  return appSkills.get(dirname(resolve(filePath)));
}

const SKILL_ENTRY_FILE = 'SKILL.md';

export function builtinSkillsDirectory(): string {
  return join(hostPorts().paths.home(), '.dela', 'skills');
}

export function globalSkillDirectories(): string[] {
  return [
    builtinSkillsDirectory(),
    join(hostPorts().paths.home(), '.agents', 'skills'),
    join(piAgentDir(), 'skills'),
  ];
}

export function isRegisteredBuiltinSkill(name: string, filePath: string): boolean {
  if (!registeredSkills.some((skill) => skill.name === name)) return false;
  try {
    const path = relative(realpathSync(builtinSkillsDirectory()), realpathSync(filePath));
    return path === join(name, SKILL_ENTRY_FILE);
  } catch {
    return false;
  }
}

export function isGlobalSkillDisabled(disabled: ReadonlySet<string>, skill: { name: string }) {
  const key = normalizeSkillKey(skill.name);
  return disabled.has(key) || [...disabled].some((name) => normalizeSkillKey(name) === key);
}

const installed = new Set<BuiltinSkill>();
/** 每个内置 Skill 首次可用时同步一次，允许用户在引导中途补齐凭据。 */
export function ensureBuiltinSkills(): void {
  for (const skill of registeredSkills) {
    if (installed.has(skill) || skill.available?.() === false) continue;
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
    installed.add(skill);
  }
}

export function readDisabledSkills(): Set<string> {
  const row = hostPorts()
    .database()
    .prepare("SELECT value FROM workspace_settings WHERE key='skills-disabled'")
    .get() as { value: string } | undefined;
  const parsed = z.array(z.string()).safeParse(row ? JSON.parse(row.value) : []);
  return new Set(parsed.success ? parsed.data.map(normalizeSkillKey) : []);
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

async function globalSkills(): Promise<SkillView[]> {
  const disabled = readDisabledSkills();
  const skills: SkillView[] = [];
  const builtin = new Map(registeredSkills.map((skill) => [skill.name, skill]));
  for (const skill of await discoverSkills([
    ...globalSkillDirectories(),
    ...appSkillDirectories(),
  ])) {
    const { name, filePath: path } = skill;
    const owner = appSkillOwner(path);
    const origin: SkillOrigin = owner
      ? 'app'
      : isRegisteredBuiltinSkill(name, path)
        ? 'builtin'
        : 'user';
    skills.push({
      id: path,
      ...(owner && { group: owner.app }),
      name,
      description:
        (origin === 'builtin' ? builtin.get(name)?.settingsDescription : undefined) ??
        skill.description,
      enabled: !isGlobalSkillDisabled(disabled, skill),
      path,
      origin,
    });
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
  const global = await globalSkills();
  const names = new Set(global.map((skill) => normalizeSkillKey(skill.name)));
  const project = await projectSkills(readDisabledSkillPaths());
  return [...global, ...project.filter((skill) => !names.has(normalizeSkillKey(skill.name)))];
}

export async function setGlobalSkillEnabled(name: string, enabled: boolean): Promise<void> {
  const disabled = readDisabledSkills();
  const key = normalizeSkillKey(name);
  if (enabled) disabled.delete(key);
  else disabled.add(key);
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
