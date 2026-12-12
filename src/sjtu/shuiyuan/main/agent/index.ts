import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const shuiyuanSkill: BuiltinSkill = {
  name: 'shuiyuan',
  settingsDescription: '上海交大水源社区（BBS）：搜索与浏览话题、读帖子正文、把帖子导出到项目',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'shuiyuan/scripts/run.cjs' },
  ],
};
