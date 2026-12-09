import type { CommandDomain } from '../../../../core/capabilities/commands';
import skill from './skill/SKILL.md?raw';
import { listShuiyuanCategoriesTool } from './list-categories';
import { listShuiyuanTopicsTool } from './list-topics';
import { linkShuiyuanTopicTool } from './link-topic';
import { readShuiyuanPostsTool } from './read-posts';
import { readShuiyuanTopicTool } from './read-topic';
import { searchShuiyuanTopicsTool } from './search-topics';
import { shuiyuanStatusTool } from './status';

export const shuiyuanDomain = {
  name: 'shuiyuan',
  description: 'Search, read, and export Shuiyuan topics.',
  skill: {
    name: 'shuiyuan',
    settingsDescription: '上海交大水源社区（BBS）：搜索与浏览话题、读帖子正文、把帖子导出到项目',
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands: {
    shuiyuan_status: shuiyuanStatusTool,
    search_shuiyuan_topics: searchShuiyuanTopicsTool,
    list_shuiyuan_topics: listShuiyuanTopicsTool,
    list_shuiyuan_categories: listShuiyuanCategoriesTool,
    read_shuiyuan_topic: readShuiyuanTopicTool,
    read_shuiyuan_posts: readShuiyuanPostsTool,
    link_shuiyuan_topic: linkShuiyuanTopicTool,
  },
} satisfies CommandDomain;
