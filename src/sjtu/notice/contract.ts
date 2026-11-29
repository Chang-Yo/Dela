import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export interface NoticeFeed {
  id: number;
  url: string;
  title: string;
}

const feeds = z.custom<NoticeFeed[]>();

export const noticeContract = defineContract('notice', {
  list: { input: z.undefined(), output: feeds },
  add: { input: z.string().trim().min(1).max(2000), output: feeds },
  remove: { input: z.number().int().positive(), output: feeds },
});
