import type { CommandDomain } from '../../../../core/capabilities/commands';
import skill from './skill/SKILL.md?raw';
import { queryScheduleTool } from './query-schedule';

export const timetableDomain = {
  name: 'timetable',
  description: 'Read the course timetable.',
  skill: {
    name: 'curriculum',
    settingsDescription: '课表：查询从教学信息服务网同步的课程安排',
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands: {
    query_schedule: queryScheduleTool,
  },
} satisfies CommandDomain;
