import { z } from 'zod';
import { defineContract } from '@dela/platform/contract';
import { appId } from '@dela/sdk/manifest';
import { method } from '@dela/sdk/channel';
import type { AppIdentity } from '@dela/sdk';

export interface AppInfo extends AppIdentity {
  publisher: string;
  instance: string;
  labels: Record<string, string>;
  revision: string;
  enabled: boolean;
  agent: boolean;
  grants: string[];
  views: { id: string; title: string }[];
  primary?: string;
  preset?: string;
  icon?: string;
  skills: number;
  servers: number;
  backend: boolean;
  previous: boolean;
}
export interface AppTarget {
  id: string;
  view: string;
  params?: unknown;
  link?: string;
}
export interface AppPage {
  app: AppIdentity;
  token: string;
  url: string;
  params?: unknown;
}
const apps = z.custom<AppInfo[]>();
const target = z.object({
  id: appId,
  view: method,
  params: z.unknown().optional(),
  link: z.string().uuid().optional(),
});
const token = z.string().uuid();
export const appsContract = defineContract(
  'apps',
  {
    list: { input: z.undefined(), output: apps },
    install: { input: z.undefined(), output: apps },
    update: {
      input: z.object({
        id: appId,
        action: z.enum([
          'enable',
          'disable',
          'agentOn',
          'agentOff',
          'uninstall',
          'rollback',
          'allow',
          'revoke',
        ]),
        permission: z.string().optional(),
      }),
      output: apps,
    },
    open: { input: target, output: z.custom<AppPage>() },
    close: { input: token, output: z.void() },
    request: {
      input: z.object({ token, method, input: z.unknown().optional() }),
      output: z.unknown(),
    },
  },
  {
    list: apps,
    navigate: z.custom<AppTarget>(),
    pageEvent: z.custom<{ token: string; topic: string; value: unknown }>(),
    openDocument: z.string(),
    compose: z.string(),
  },
);
declare module '../../app/module' {
  interface NavTargets {
    apps: {};
    application: AppTarget;
  }
}
