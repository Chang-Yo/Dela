import type { MailServerConfig } from '../contract';

interface MailPreset {
  readonly label: string;
  readonly domain: string;
  readonly server: MailServerConfig;
  readonly passwordHint: string;
}

export const mailPresets: readonly MailPreset[] = [
  {
    label: '交大邮箱',
    domain: 'sjtu.edu.cn',
    server: {
      imapHost: 'mail.sjtu.edu.cn',
      imapPort: 993,
      smtpHost: 'mail.sjtu.edu.cn',
      smtpPort: 465,
    },
    passwordHint: 'jAccount 密码',
  },
];
