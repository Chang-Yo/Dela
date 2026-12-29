import { academicsCommands } from './commands';

export const academicsMcp = {
  id: 'academics',
  label: '成绩与学业',
  instructions:
    'Only query grades and ranks at the user’s request. Keep personal academic data out of public searches and community tools. Resolve ambiguous program choices before downloading.',
  commands: academicsCommands,
};
