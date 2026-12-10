import { z } from 'zod';
import { listShuiyuanTopics } from '../../../api';
import { cursorPage, freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { requireShuiyuanBound, slimTopicSummary, withShuiyuanErrors } from './helpers';

export const searchShuiyuanTopicsTool = tool(
  'Search Shuiyuan topics by keyword. Use topicId with read_shuiyuan_topic or pass nextCursor unchanged to continue searching.',
  z
    .object({
      query: z.string().trim().min(1).max(200),
      nextCursor: z.string().min(1).max(500).optional(),
    })
    .strict(),
  async ({ query, nextCursor }) => {
    requireShuiyuanBound();
    const result = await withShuiyuanErrors(() =>
      listShuiyuanTopics({ kind: 'search', query }, nextCursor),
    );
    return {
      ...cursorPage(result.topics.map(slimTopicSummary), result.moreUrl),
      freshness: freshness('realtime'),
    };
  },
);
