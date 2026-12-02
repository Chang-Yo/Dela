import { z } from 'zod';
import { exportCanvasSource } from '../resources';
import { workspaceEntryIdSchema } from '../../../../modules/workspace/contract';
import { name, tool, toolError } from '../../../../core/capabilities/domain-tools';

export const linkCanvasSourceTool = tool(
  '把 Canvas 课程资料导出到本地项目或文件夹（本地写）。sourceId 为 Canvas 资料的引用 id（search 命令结果里 ref 的 id）；课件复制为文件，页面导出 Markdown，同名文件自动另存。水源帖子请用 link_shuiyuan_topic。',
  z
    .object({ parentId: workspaceEntryIdSchema, sourceId: z.string().min(1).max(512), name })
    .strict(),
  async (input) => {
    try {
      const entry = await exportCanvasSource(input.sourceId, input.parentId, input.name);
      return { ref: { type: 'workspace', id: entry.id }, entry };
    } catch (error) {
      if (error instanceof Error && error.message.includes('资料不存在'))
        throw toolError('NOT_FOUND', error.message);
      throw error;
    }
  },
);
