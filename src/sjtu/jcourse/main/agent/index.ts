import { jcourseCommands } from './commands';

export const jcourseMcp = {
  id: 'jcourse',
  label: '开课与选课社区',
  instructions:
    'Distinguish official offerings and syllabi from community reviews. Show the exact target and proposed change before asking for confirmation. Never retry an interrupted write without checking current state.',
  commands: jcourseCommands,
};
