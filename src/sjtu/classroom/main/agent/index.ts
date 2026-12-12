import type { BuiltinSkill } from '../../../../core/capabilities/skills';
import skill from './skill/SKILL.md?raw';

export const classroomSkill: BuiltinSkill = {
  name: 'classroom',
  settingsDescription: '交大课堂录像：查询课程节次，按时间范围读取语音识别文稿，批量保存完整文稿',
  files: [
    { path: 'SKILL.md', content: skill },
    { path: 'scripts/run.cjs', bundled: 'classroom/scripts/run.cjs' },
  ],
};
