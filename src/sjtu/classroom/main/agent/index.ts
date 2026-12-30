import { classroomCommands } from './commands';

export const classroomMcp = {
  id: 'classroom',
  label: '课堂录像与文稿',
  instructions:
    'Find a course and its recording before reading or saving the transcript. Distinguish missing transcripts from failed requests.',
  commands: classroomCommands,
};
