import { isAbsolute } from 'node:path';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import { exportShuiyuanTopicToDirectory } from '../../../export';
import { tool } from '../../../../../../core/capabilities/domain-tools';
import { withShuiyuanErrors } from './helpers';

export const linkShuiyuanTopicTool = tool(
  'Export a topic as Markdown and assets to a local project or folder.',
  z
    .object({
      topicId: z.number().int().positive(),
      directory: z.string().min(1),
    })
    .strict(),
  async ({ topicId, directory }) => {
    if (!isAbsolute(directory) || !(await stat(directory)).isDirectory())
      throw new Error('Use an absolute local directory.');
    const path = await withShuiyuanErrors(() => exportShuiyuanTopicToDirectory(topicId, directory));
    return {
      ref: { type: 'workspace', id: path },
      onlineRef: { type: 'shuiyuan-online', id: topicId },
      path,
    };
  },
);
