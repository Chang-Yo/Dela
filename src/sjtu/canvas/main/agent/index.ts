import { canvasCommands } from './commands';

export const canvasMcp = {
  id: 'canvas',
  label: 'Canvas 课程与作业',
  instructions:
    'Use cached courses and assignments first. Refresh missing or stale data before reporting deadlines. Export resources only into a directory selected by the user.',
  commands: canvasCommands,
};
