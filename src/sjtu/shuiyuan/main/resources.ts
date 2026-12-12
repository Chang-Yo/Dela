import { z } from 'zod';
import { freshness } from '../../../core/capabilities/domain-tools';
import type { ResourceResolver } from '../../../core/capabilities/resources';
import { getShuiyuanTopic } from './api';
import { requireShuiyuanBound, withShuiyuanErrors } from './agent/skill/scripts/helpers';
import { shuiyuanPostsHtml, shuiyuanTopicUrl } from './sources';

export const shuiyuanOnlineResourceResolver: ResourceResolver<{
  type: 'shuiyuan-online';
  id: number;
}> = {
  schema: z
    .object({ type: z.literal('shuiyuan-online'), id: z.number().int().positive() })
    .strict(),
  description:
    '{"type":"shuiyuan-online","id":<topic ID>} — Live Shuiyuan topic (no cached fallback).',
  async read(ref, offset, limit) {
    requireShuiyuanBound();
    const detail = await withShuiyuanErrors(() => getShuiyuanTopic(ref.id));
    const text = shuiyuanPostsHtml(detail.posts);
    return {
      ref,
      title: detail.title,
      format: 'html',
      revision: null,
      url: shuiyuanTopicUrl(ref.id),
      freshness: freshness('realtime', detail.lastPostedAt),
      ...(detail.posts.length < detail.stream.length
        ? {
            note: `Read ${detail.posts.length} of ${detail.stream.length} posts. Continue with read_shuiyuan_topic and read_shuiyuan_posts.`,
          }
        : {}),
      text: text.slice(offset, offset + limit),
      totalCharacters: text.length,
      nextOffset: offset + limit < text.length ? offset + limit : null,
    };
  },
};
