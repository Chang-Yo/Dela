import { z } from 'zod';
import type { ShuiyuanFeed } from '../../../../contract';
import { listShuiyuanTopics } from '../../../api';
import { cursorPage, freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { requireShuiyuanBound, slimTopicSummary, withShuiyuanErrors } from './helpers';

const listTopicsInput = z
  .object({
    kind: z.enum(['latest', 'featured', 'category', 'tag']),
    categoryId: z.number().int().positive().optional(),
    tag: z.string().trim().min(1).max(60).optional(),
    nextCursor: z.string().min(1).max(500).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'category' && value.categoryId === undefined)
      ctx.addIssue({
        code: 'custom',
        message: 'kind=category requires categoryId.',
      });
    if (value.kind === 'tag' && value.tag === undefined)
      ctx.addIssue({ code: 'custom', message: 'kind=tag requires tag.' });
    if (value.kind !== 'category' && value.categoryId !== undefined)
      ctx.addIssue({ code: 'custom', message: 'Use categoryId only with kind=category.' });
    if (value.kind !== 'tag' && value.tag !== undefined)
      ctx.addIssue({ code: 'custom', message: 'Use tag only with kind=tag.' });
  });

export const listShuiyuanTopicsTool = tool(
  'Browse Shuiyuan topics by feed, category, or tag. Get categoryId from list_shuiyuan_categories. Pass nextCursor unchanged to continue.',
  listTopicsInput,
  async (input) => {
    requireShuiyuanBound();
    const feed: ShuiyuanFeed =
      input.kind === 'category'
        ? { kind: 'category', categoryId: input.categoryId! }
        : input.kind === 'tag'
          ? { kind: 'tag', tag: input.tag! }
          : { kind: input.kind };
    const result = await withShuiyuanErrors(() => listShuiyuanTopics(feed, input.nextCursor));
    return {
      ...cursorPage(result.topics.map(slimTopicSummary), result.moreUrl),
      freshness: freshness('realtime'),
    };
  },
);
