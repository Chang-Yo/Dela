import { z } from 'zod';
import type { AppLibraryEntry } from '@dela-agent/sdk';
import type { DocumentContent, WorkspaceEntry } from '@dela-agent/platform/protocol/workbench';
import { defineContract } from '@dela-agent/platform/contract';
import { appId } from '@dela-agent/sdk/manifest';
import { method } from '@dela-agent/sdk/channel';
import type { AppIdentity } from '@dela-agent/sdk';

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
  library?: { label: string; key: string };
  notices?: string;
  projectMenu?: { label: string; view: string };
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
const source = z.object({ id: appId, key: z.string().regex(/^[a-f0-9]{64}$/) });
const item = source.extend({ entry: z.string().min(1).max(512) });
export const appsContract = defineContract(
  'apps',
  {
    list: { input: z.undefined(), output: apps },
    references: {
      input: z.undefined(),
      output: z.array(z.object({ path: z.string(), title: z.string() })),
    },
    library: {
      input: source.extend({ force: z.boolean().optional() }),
      output: z.custom<AppLibraryEntry[]>(),
    },
    read: { input: item, output: z.custom<DocumentContent>() },
    exportToProject: {
      input: item.extend({ parentId: z.string().min(1).max(4096) }),
      output: z.custom<WorkspaceEntry>(),
    },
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
declare module '../../../../../host/module' {
  interface NavTargets {
    apps: {};
    application: AppTarget;
  }
}
