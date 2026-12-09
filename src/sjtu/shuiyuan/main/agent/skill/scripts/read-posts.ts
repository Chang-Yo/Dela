import { z } from 'zod';
import { loadShuiyuanPosts } from '../../../api';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { requireShuiyuanBound, slimPost, withShuiyuanErrors } from './helpers';

export const readShuiyuanPostsTool = tool(
  'Read up to 50 posts by ID from read_shuiyuan_topic. Check missingPostIds for unavailable posts.',
  z
    .object({
      topicId: z.number().int().positive(),
      postIds: z.array(z.number().int().positive()).min(1).max(50),
    })
    .strict(),
  async ({ topicId, postIds }) => {
    requireShuiyuanBound();
    const posts = await withShuiyuanErrors(() => loadShuiyuanPosts(topicId, postIds));
    const found = new Set(posts.map((post) => post.id));
    const missingPostIds = postIds.filter((id) => !found.has(id));
    return {
      topicId,
      posts: posts.map(slimPost),
      ...(missingPostIds.length ? { missingPostIds } : {}),
      freshness: freshness('realtime'),
    };
  },
);
