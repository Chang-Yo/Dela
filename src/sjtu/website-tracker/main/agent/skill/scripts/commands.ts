import { z } from 'zod';
import { offset, query, tool, uuid } from '../../../../../../core/capabilities/domain-tools';
import {
  listTrackedSites,
  listTrackedTopics,
  queryTopicMatches,
  queryTrackedNotices,
  readTrackedNotice,
} from './store';

const listSitesTool = tool(
  'List all subscribed university websites with sync status, signal level, delivery mode, and announcement counts.',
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

const listTopicsTool = tool(
  'List configured cross-site topic alerts with their query rules, delivery mode, and public match counts.',
  z.object({}).strict(),
  () => listTrackedTopics(),
);

const queryTopicMatchesTool = tool(
  'List public cross-site announcements matched by configured topic alerts.',
  z
    .object({
      topicAlertId: uuid.optional(),
      limit: z.number().int().min(1).max(50).default(20),
      offset,
    })
    .strict(),
  (input) => queryTopicMatches(input),
);

export const websiteTrackerCommands = {
  list_sites: listSitesTool,
  query_notices: queryNoticesTool,
  read_notice: readNoticeTool,
  list_topics: listTopicsTool,
  query_topic_matches: queryTopicMatchesTool,
};
