import { queryScheduleTool } from './query-schedule';
import { onlineSchedule, examSchedule } from './teaching';

export const timetableCommands = {
  query_schedule: queryScheduleTool,
  online_schedule: onlineSchedule,
  exam_schedule: examSchedule,
};
