import { mailCommands } from './commands';

export const mailMcp = {
  id: 'mail',
  label: '邮箱',
  instructions:
    'Search cached messages. Preparing a draft does not send mail. Open the draft in Dela for review.',
  commands: mailCommands,
};
