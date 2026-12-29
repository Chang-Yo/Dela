import { timetableCommands } from './commands';

export const timetableMcp = {
  id: 'timetable',
  label: '课表与考试',
  instructions:
    'Use query_schedule for cached dates, online_schedule for live and historical classes, and exam_schedule for published exams. Check coverage and week ranges before concluding that a date is free.',
  commands: timetableCommands,
};
