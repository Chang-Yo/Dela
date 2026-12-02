import { z } from 'zod';
import { freshness } from '../../../core/capabilities/domain-tools';
import type { ResourceResolver } from '../../../core/capabilities/resources';
import { getShuiyuanTopic } from './api';
import { requireShuiyuanBound, withShuiyuanErrors } from './agent/helpers';
import { shuiyuanPostsHtml, shuiyuanTopicUrl } from './sources';

export const shuiyuanOnlineResourceResolver: ResourceResolver<{
  type: 'shuiyuan-online';
  id: number;
}> = {
  schema: z
    .object({ type: z.literal('shuiyuan-online'), id: z.number().int().positive() })
    .strict(),
  description:
    '{"type":"shuiyuan-online","id":<帖子 id>}：联网读取水源帖子的最新内容，失败时不改读本地快照',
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
            note: `只读到前 ${detail.posts.length}/${detail.stream.length} 楼，用 read_shuiyuan_topic 与 read_shuiyuan_posts 续读`,
          }
        : {}),
      text: text.slice(offset, offset + limit),
      totalCharacters: text.length,
      nextOffset: offset + limit < text.length ? offset + limit : null,
    };
  },
};
