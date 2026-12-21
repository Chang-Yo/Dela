import { resolve } from 'node:path';
import { hostPorts } from '@dela-agent/platform/ports';
import type { Skill } from '@earendil-works/pi-coding-agent';
import { isPiProjectSkill, loadPi, piAgentDir } from '../agent/pi';
import { normalizeSkillKey } from '../harness/token-estimate';

export async function discoverSkills(
  directories: readonly string[],
  additional: readonly Skill[] = [],
) {
  const pi = await loadPi();
  const skills = new Map<string, Skill>();
  const inactive = hostPorts().inactiveSkill;
  const add = (skill: Skill) => {
    if (inactive?.(skill.filePath)) return;
    const key = normalizeSkillKey(skill.name);
    if (key && !skills.has(key)) skills.set(key, skill);
  };
  for (const dir of directories) pi.loadSkillsFromDir({ dir, source: 'user' }).skills.forEach(add);
  additional.forEach(add);
  return [...skills.values()];
}

export interface DiscoveredSkill {
  name: string;
  description: string;
  path: string;
}

export async function discoverProjectSkills(cwd: string): Promise<DiscoveredSkill[]> {
  const pi = await loadPi();
  const loader = new pi.DefaultResourceLoader({
    cwd,
    agentDir: piAgentDir(),
    settingsManager: pi.SettingsManager.inMemory({}),
    noExtensions: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  return loader
    .getSkills()
    .skills.filter(
      (skill) => skill.sourceInfo.scope === 'project' && !isPiProjectSkill(skill.filePath, cwd),
    )
    .map((skill) => ({
      name: skill.name,
      description: skill.description,
      path: resolve(skill.filePath),
    }));
}
