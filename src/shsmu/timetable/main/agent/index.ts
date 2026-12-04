import type { CommandDomain } from '../../../../core/capabilities/commands';
import skill from './skill/SKILL.md?raw';
import { queryScheduleTool } from './query-schedule';

export const shsmuTimetableDomain = {
  name: 'shsmu-timetable',
  description: '上海交通大学医学院课表：按日期范围查询已同步课程',
  skill: { name: 'shsmu-curriculum', files: [{ path: 'SKILL.md', content: skill }] },
  commands: {
    query_shsmu_schedule: queryScheduleTool,
  },
} satisfies CommandDomain;
