import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export type WebsiteTrackerCardStatus = 'waiting' | 'scanning' | 'synced' | 'partial' | 'failed';

export type WebsiteTrackerPostChangeKind =
  | 'deadline'
  | 'event_time'
  | 'location'
  | 'eligibility'
  | 'application_method'
  | 'attachment';

export interface WebsiteTrackerPostChange {
  readonly kind: WebsiteTrackerPostChangeKind;
  readonly before: string;
  readonly after: string;
}

export interface WebsiteTrackerPost {
  readonly id: string;
  readonly subscriptionId: string;
  readonly host: string;
  readonly title: string;
  readonly publishedAt: string;
  readonly effectiveAt: string;
  readonly originalUrl: string;
  readonly summary: string;
  readonly attachmentUrls: readonly string[];
  readonly contentScope: 'full_body' | 'partial_body' | 'title_only';
  readonly decision: 'included' | 'uncertain';
  readonly focus: boolean;
  readonly isNew: boolean;
  readonly archiveOnly: boolean;
  readonly wechatAuthRequired: boolean;
  readonly textChangePendingReview: boolean;
  readonly changes: readonly WebsiteTrackerPostChange[];
}

export interface WebsiteTrackerTopicGroup {
  readonly title: string;
  readonly summary: string;
  readonly itemIds: readonly string[];
}

export interface WebsiteTrackerCoverageGap {
  readonly label: string;
  readonly reason: string;
  readonly url?: string;
}

export interface WebsiteTrackerAlertEvent {
  readonly kind: 'updates' | 'auth_required' | 'consent_required';
  readonly subscriptionId: string;
  readonly host: string;
  readonly title: string;
  readonly description: string;
}

export interface WebsiteTrackerDigestView {
  readonly id: string;
  readonly scanRunId: string;
  readonly modelId: string;
  readonly brief: string;
  readonly fullMarkdown: string;
  readonly confirmedCount: number;
  readonly uncertainCount: number;
  readonly newCount: number;
  readonly updatedCount: number;
  readonly windowStart: string | null;
  readonly windowEnd: string | null;
  readonly posts: readonly WebsiteTrackerPost[];
  readonly archivePosts: readonly WebsiteTrackerPost[];
  readonly groups: readonly WebsiteTrackerTopicGroup[];
  readonly coverageGaps: readonly WebsiteTrackerCoverageGap[];
  readonly createdAt: string;
}

export interface WebsiteTrackerCard {
  readonly subscriptionId: string;
  readonly entryUrl: string;
  readonly siteTimezone: string;
  readonly status: WebsiteTrackerCardStatus;
  readonly authRequired: boolean;
  readonly consentRequired: boolean;
  readonly canRetryModel: boolean;
  readonly latestErrorCode: string | null;
  readonly externalLlmConsentAt: string | null;
  readonly digest: WebsiteTrackerDigestView | null;
}

const subscriptionId = z.string().trim().min(1).max(128);
const entryUrl = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    const parsed = URL.parse(value);
    return Boolean(parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:'));
  }, '请输入有效的 http(s) 官网地址');

const cards = z.custom<readonly WebsiteTrackerCard[]>();
const card = z.custom<WebsiteTrackerCard>();
const alert = z.custom<WebsiteTrackerAlertEvent>();

export const websiteTrackerContract = defineContract(
  'websiteTracker',
  {
    list: { input: z.undefined(), output: cards },
    add: {
      input: z.object({
        entryUrl,
        preference: z.string().max(4000).optional(),
      }),
      output: card,
    },
    refresh: { input: subscriptionId, output: cards },
    updatePreference: {
      input: z.object({
        subscriptionId,
        preference: z.string().max(4000),
      }),
      output: cards,
    },
    remove: { input: subscriptionId, output: cards },
    grantConsent: { input: subscriptionId, output: cards },
    retryModel: { input: subscriptionId, output: cards },
  },
  {
    list: cards,
    alert,
  },
);

declare module '../../app/module' {
  interface NavTargets {
    websiteTracker: { subscriptionId?: string };
  }
}
