import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export type WebsiteTrackerCardStatus = 'waiting' | 'scanning' | 'synced' | 'partial' | 'failed';

export interface WebsiteTrackerDigestView {
  readonly id: string;
  readonly scanRunId: string;
  readonly modelId: string;
  readonly brief: string;
  readonly fullMarkdown: string;
  readonly confirmedCount: number;
  readonly uncertainCount: number;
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
  },
);

declare module '../../app/module' {
  interface NavTargets {
    websiteTracker: { subscriptionId?: string };
  }
}
