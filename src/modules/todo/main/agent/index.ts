import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';
export const todoSkill: BuiltinSkill = {
  name: 'todo',
  settingsDescription:
    '待办与日程：查询、创建、完成个人待办与个人安排，查看外部来源（如 Canvas 作业）同步来的条目',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'todo/scripts/run.cjs' },
  ],
};
