import type { CommandDomain } from '../../../../core/capabilities/commands';
import skill from './skill/SKILL.md?raw';
import { listMailFoldersTool } from './list-folders';
import { prepareEmailTool } from './prepare-email';
import { searchMailTool } from './search-mail';

export const mailDomain = {
  name: 'mail',
  description: 'Search mail and prepare drafts.',
  skill: {
    name: 'mail',
    settingsDescription: '邮箱：搜索邮件、读正文与附件、准备邮件草稿',
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands: {
    search_mail: searchMailTool,
    list_mail_folders: listMailFoldersTool,
    prepare_email: prepareEmailTool,
  },
} satisfies CommandDomain;
