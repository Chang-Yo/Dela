import { z } from 'zod';
import { offset, query, tool, uuid } from '../../../../../../core/capabilities/domain-tools';
import { listTrackedSites, queryTrackedNotices, readTrackedNotice } from './store';

const listSitesTool = tool(
  'List all subscribed university websites with sync status and announcement counts.',
  z.object({}).strict(),
  () => listTrackedSites(),
);

const queryNoticesTool = tool(
  'Search cached university website announcements with optional host, keyword, focus, new, and 8-14 day archive filters.',
  z
    .object({
      subscriptionId: uuid.optional(),
      host: z.string().trim().min(1).max(200).optional(),
      query,
      onlyFocus: z.boolean().default(false),
      onlyNew: z.boolean().default(false),
      includeArchive: z.boolean().default(false),
      limit: z.number().int().min(1).max(50).default(20),
      offset,
    })
    .strict(),
  (input) => queryTrackedNotices(input),
);

const readNoticeTool = tool(
  'Read the full cached body text, attachments, key dates, and revision history for one tracked announcement by its official originalUrl.',
  z
    .object({
      originalUrl: z.string().trim().min(1).max(2000),
      subscriptionId: uuid.optional(),
    })
    .strict(),
  (input) => readTrackedNotice(input),
);

export const websiteTrackerCommands = {
  list_sites: listSitesTool,
  query_notices: queryNoticesTool,
  read_notice: readNoticeTool,
};
