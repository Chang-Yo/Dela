import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export type WebsiteTrackerCardStatus = 'waiting' | 'scanning' | 'synced' | 'partial' | 'failed';
export type WebsiteTrackerSignalLevel = 'all' | 'actionable_only';
export type WebsiteTrackerChannelPolicy = 'enabled' | 'muted' | 'priority';
export type WebsiteTrackerDeliveryMode = 'immediate' | 'daily_digest' | 'weekly_digest';
export type WebsiteTrackerSuppressionKind =
  | 'message_id'
  | 'url_pattern'
  | 'title_keyword'
  | 'channel_url';

export interface WebsiteTrackerDeliveryPolicy {
  readonly mode: WebsiteTrackerDeliveryMode;
  readonly hourLocal?: number;
  readonly weekday?: number;
}

export interface WebsiteTrackerChannelInfo {
  readonly channelUrl: string;
  readonly channelLabel: string | null;
  readonly policy: WebsiteTrackerChannelPolicy;
  readonly lastSuccessAt: string | null;
  readonly lastErrorCode: string | null;
  readonly lastErrorDetail: string | null;
}

export interface WebsiteTrackerPreferencePreviewItem {
  readonly messageId: string;
  readonly title: string;
  readonly publishedAt: string;
  readonly originalUrl: string;
  readonly contentScope: 'full_body' | 'partial_body' | 'title_only';
  readonly accessLevel: 'public' | 'authenticated';
  readonly decision: 'included' | 'excluded' | 'uncertain';
  readonly focus: boolean;
  readonly summary: string;
  readonly actionable: boolean;
}

export interface WebsiteTrackerPreferencePreview {
  readonly subscriptionId: string;
  readonly candidatePreference: string;
  readonly signalLevel: WebsiteTrackerSignalLevel;
  readonly modelId: string;
  readonly totalEvaluated: number;
  readonly includedCount: number;
  readonly focusCount: number;
  readonly excludedCount: number;
  readonly uncertainCount: number;
  readonly items: readonly WebsiteTrackerPreferencePreviewItem[];
}

export interface WebsiteTrackerSuppressionRule {
  readonly id: string;
  readonly subscriptionId: string | null;
  readonly kind: WebsiteTrackerSuppressionKind;
  readonly pattern: string;
  readonly reason: string | null;
  readonly sourceAccessLevel: 'public' | 'authenticated' | null;
  readonly createdAt: string;
}

export interface WebsiteTrackerTopicAlert {
  readonly id: string;
  readonly name: string;
  readonly queryText: string;
  readonly subscriptionIds: readonly string[] | null;
  readonly signalLevel: WebsiteTrackerSignalLevel;
  readonly deliveryMode: WebsiteTrackerDeliveryMode;
  readonly deliveryHourLocal: number;
  readonly deliveryWeekday: number;
  readonly enabled: boolean;
  readonly ruleVersion: number;
  readonly lastEvaluatedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WebsiteTrackerTopicMatchSource {
  readonly subscriptionId: string;
  readonly entryUrl: string;
  readonly siteName: string;
  readonly messageId: string;
  readonly originalUrl: string;
  readonly contentScope: 'full_body' | 'partial_body' | 'title_only';
}

export interface WebsiteTrackerTopicMatch {
  readonly canonicalMessageId: string;
  readonly title: string;
  readonly publishedAt: string;
  readonly effectiveAt: string;
  readonly originalUrl: string;
  readonly primarySiteName: string;
  readonly summary: string;
  readonly focus: boolean;
  readonly isNew: boolean;
  readonly hasMajorChange: boolean;
  readonly attachmentUrls: readonly string[];
  readonly contentScope: 'full_body' | 'partial_body' | 'title_only';
  readonly accessLevel: 'public' | 'authenticated';
  readonly sources: readonly WebsiteTrackerTopicMatchSource[];
  readonly matchedAt: string;
}

export interface WebsiteTrackerFeedExportResult {
  readonly format: 'atom' | 'jsonfeed';
  readonly filename: string;
  readonly mimeType: string;
  readonly content: string;
  readonly itemCount: number;
}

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
  readonly kind: 'updates' | 'topic' | 'auth_required' | 'consent_required';
  readonly subscriptionId: string;
  readonly topicAlertId?: string;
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
  readonly signalLevel: WebsiteTrackerSignalLevel;
  readonly deliveryPolicy: WebsiteTrackerDeliveryPolicy;
  readonly status: WebsiteTrackerCardStatus;
  readonly authRequired: boolean;
  readonly consentRequired: boolean;
  readonly canRetryModel: boolean;
  readonly latestErrorCode: string | null;
  readonly externalLlmConsentAt: string | null;
  readonly digest: WebsiteTrackerDigestView | null;
}

const subscriptionId = z.string().trim().min(1).max(128);
const ruleId = z.string().trim().min(1).max(128);
const topicId = z.string().trim().min(1).max(128);
const httpUrl = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    const parsed = URL.parse(value);
    return Boolean(parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:'));
  }, '请输入有效的 http(s) 官网地址');

const signalLevelSchema = z.enum(['all', 'actionable_only']);
const channelPolicySchema = z.enum(['enabled', 'muted', 'priority']);
const deliveryModeSchema = z.enum(['immediate', 'daily_digest', 'weekly_digest']);
const suppressionKindSchema = z.enum(['message_id', 'url_pattern', 'title_keyword', 'channel_url']);

const cards = z.custom<readonly WebsiteTrackerCard[]>();
const card = z.custom<WebsiteTrackerCard>();
const channels = z.custom<readonly WebsiteTrackerChannelInfo[]>();
const preview = z.custom<WebsiteTrackerPreferencePreview>();
const suppressions = z.custom<readonly WebsiteTrackerSuppressionRule[]>();
const topicAlerts = z.custom<readonly WebsiteTrackerTopicAlert[]>();
const topicMatches = z.custom<readonly WebsiteTrackerTopicMatch[]>();
const feedExport = z.custom<WebsiteTrackerFeedExportResult>();
const alert = z.custom<WebsiteTrackerAlertEvent>();

export const websiteTrackerContract = defineContract(
  'websiteTracker',
  {
    list: { input: z.undefined(), output: cards },
    add: {
      input: z.object({
        entryUrl: httpUrl,
        preference: z.string().max(4000).optional(),
        signalLevel: signalLevelSchema.optional(),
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
    setSignalLevel: {
      input: z.object({
        subscriptionId,
        signalLevel: signalLevelSchema,
      }),
      output: cards,
    },
    configureDelivery: {
      input: z.object({
        subscriptionId,
        mode: deliveryModeSchema,
        hourLocal: z.number().int().min(0).max(23).optional(),
        weekday: z.number().int().min(0).max(6).optional(),
      }),
      output: cards,
    },
    listChannels: { input: subscriptionId, output: channels },
    setChannelPolicy: {
      input: z.object({
        subscriptionId,
        channelUrl: httpUrl,
        policy: channelPolicySchema,
      }),
      output: channels,
    },
    previewPreference: {
      input: z.object({
        subscriptionId,
        candidatePreference: z.string().max(4000),
        signalLevel: signalLevelSchema.optional(),
      }),
      output: preview,
    },
    listSuppressions: { input: subscriptionId.optional(), output: suppressions },
    addSuppression: {
      input: z.object({
        subscriptionId: subscriptionId.nullable().optional(),
        kind: suppressionKindSchema,
        pattern: z.string().trim().min(1).max(2000),
        reason: z.string().max(500).optional(),
      }),
      output: suppressions,
    },
    removeSuppression: { input: ruleId, output: suppressions },
    dismissPost: {
      input: z.object({
        subscriptionId,
        originalUrl: httpUrl,
        title: z.string().max(300).optional(),
      }),
      output: cards,
    },
    listTopicAlerts: { input: z.undefined(), output: topicAlerts },
    createTopicAlert: {
      input: z.object({
        name: z.string().trim().min(1).max(120),
        queryText: z.string().trim().min(1).max(2000),
        subscriptionIds: z.array(subscriptionId).nullable().optional(),
        signalLevel: signalLevelSchema.optional(),
        deliveryMode: deliveryModeSchema.optional(),
        deliveryHourLocal: z.number().int().min(0).max(23).optional(),
        deliveryWeekday: z.number().int().min(0).max(6).optional(),
        enabled: z.boolean().optional(),
      }),
      output: topicAlerts,
    },
    updateTopicAlert: {
      input: z.object({
        id: topicId,
        name: z.string().trim().min(1).max(120).optional(),
        queryText: z.string().trim().min(1).max(2000).optional(),
        subscriptionIds: z.array(subscriptionId).nullable().optional(),
        signalLevel: signalLevelSchema.optional(),
        deliveryMode: deliveryModeSchema.optional(),
        deliveryHourLocal: z.number().int().min(0).max(23).optional(),
        deliveryWeekday: z.number().int().min(0).max(6).optional(),
        enabled: z.boolean().optional(),
      }),
      output: topicAlerts,
    },
    deleteTopicAlert: { input: topicId, output: topicAlerts },
    listTopicMatches: {
      input: z.object({
        topicAlertId: topicId,
        limit: z.number().int().min(1).max(100).optional(),
      }),
      output: topicMatches,
    },
    previewTopicAlert: {
      input: z.object({
        queryText: z.string().trim().min(1).max(2000),
        subscriptionIds: z.array(subscriptionId).optional(),
        signalLevel: signalLevelSchema.optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      output: topicMatches,
    },
    exportFeed: {
      input: z.object({
        scope: z.enum(['combined', 'subscription', 'topic']),
        format: z.enum(['atom', 'jsonfeed']),
        subscriptionId: subscriptionId.optional(),
        topicAlertId: topicId.optional(),
      }),
      output: feedExport,
    },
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
