import { z } from 'zod';
import { getShuiyuanSiteStructure } from '../../../api';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { requireShuiyuanBound, withShuiyuanErrors } from './helpers';

export const listShuiyuanCategoriesTool = tool(
  'List Shuiyuan category IDs and tags for list_shuiyuan_topics.',
  z.object({}).strict(),
  async () => {
    requireShuiyuanBound();
    const structure = await withShuiyuanErrors(() => getShuiyuanSiteStructure());
    return {
      categories: structure.categories.map(({ id, name, slug, parentId, topicCount }) => ({
        id,
        name,
        slug,
        parentId,
        topicCount,
      })),
      tags: structure.tags,
      freshness: freshness('realtime'),
    };
  },
);
