import { z } from 'zod';
import { getShuiyuanTopic } from '../../../api';
import { shuiyuanTopicUrl } from '../../../sources';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { requireShuiyuanBound, slimPost, withShuiyuanErrors } from './helpers';

/** continuation.nextPostIds 每批的楼层数（控制单次工具结果体积）。 */
const READ_POSTS_CHUNK = 50;

export const readShuiyuanTopicTool = tool(
  'Read topic details and a batch of posts. Use postNumber to start near a post. Pass continuation.nextPostIds to read_shuiyuan_posts for more.',
  z
    .object({
      topicId: z.number().int().positive(),
      postNumber: z.number().int().positive().optional(),
    })
    .strict(),
  async ({ topicId, postNumber }) => {
    requireShuiyuanBound();
    const detail = await withShuiyuanErrors(() => getShuiyuanTopic(topicId, postNumber));
    const loaded = new Set(detail.posts.map((post) => post.id));
    const remaining = detail.stream.filter((id) => !loaded.has(id));
    return {
      ref: { type: 'shuiyuan-online', id: topicId },
      url: shuiyuanTopicUrl(topicId),
      title: detail.title,
      categoryId: detail.categoryId,
      tags: detail.tags,
      postsCount: detail.postsCount,
      views: detail.views,
      likeCount: detail.likeCount,
      createdAt: detail.createdAt,
      lastPostedAt: detail.lastPostedAt,
      closed: detail.closed,
      archetype: detail.archetype,
      stream: detail.stream,
      posts: detail.posts.map(slimPost),
      continuation:
        remaining.length > 0
          ? {
              nextPostIds: remaining.slice(0, READ_POSTS_CHUNK),
              remainingCount: remaining.length,
            }
          : null,
      freshness: freshness('realtime'),
    };
  },
);
