import { z } from 'zod';
import { exportShuiyuanTopic } from '../export';
import { workspaceEntryIdSchema } from '../../../../modules/workspace/contract';
import { tool } from '../../../../core/capabilities/domain-tools';
import { withShuiyuanErrors } from './helpers';

export const linkShuiyuanTopicTool = tool(
  '将水源帖子导出为普通 Markdown 和配套资源，写入指定本地项目或文件夹。',
  z
    .object({
      topicId: z.number().int().positive(),
      parentId: workspaceEntryIdSchema,
    })
    .strict(),
  async ({ topicId, parentId }) => {
    const entry = await withShuiyuanErrors(() => exportShuiyuanTopic(topicId, parentId));
    return {
      ref: { type: 'workspace', id: entry.id },
      onlineRef: { type: 'shuiyuan-online', id: topicId },
      entry,
    };
  },
);
