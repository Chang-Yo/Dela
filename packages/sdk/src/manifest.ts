import { z } from 'zod';

const part = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const appId = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/);
const origin = z.url({ protocol: /^https$/ }).refine((value) => new URL(value).origin === value);
const title = z
  .string()
  .trim()
  .min(1)
  .max(70)
  .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value));
export const fileName = z
  .string()
  .min(1)
  .max(180)
  .refine(
    (value) =>
      value
        .split('/')
        .every(
          (p) =>
            /^[a-z0-9_@][a-z0-9._@-]*$/i.test(p) &&
            !p.endsWith('.') &&
            !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p),
        ),
    'Invalid package path',
  );
const executable = fileName.refine((p) => /^dist\/.+\.(?:c|m)?js$/.test(p));
const mcp = z.union([
  z.strictObject({ id: part, managed: z.literal(true) }),
  z.strictObject({
    id: part,
    entry: executable,
    args: z.array(z.string().max(500)).max(32).optional(),
  }),
  z.strictObject({
    id: part,
    url: z.url({ protocol: /^https$/ }).refine((s) => {
      const u = new URL(s);
      return !u.username && !u.password && !u.search && !u.hash;
    }),
  }),
]);
export const permission = z.union([
  z.enum([
    'workspace.export',
    'workspace.pickFile',
    'editor.openDocument',
    'secrets',
    'agent.run',
    'agent.files',
    'projects',
    'search',
    'media',
    'browser.session',
    'workbench.openExternal',
    'connections.provide',
    'notifications',
    'tasks',
    'library',
  ]),
  z
    .string()
    .regex(/^connections:[a-z][a-z0-9.-]+\/[a-z][a-z0-9.-]+$/)
    .max(110),
]);
export const manifest = z
  .strictObject({
    id: appId,
    name: title,
    version: z
      .string()
      .max(42)
      .regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-z0-9.-]+)?$/),
    apiVersion: z.literal(1),
    storageScope: z.enum(['app', 'connections']).optional(),
    icon: fileName.refine((v) => /^assets\/.*\.(?:png|svg)$/.test(v)).optional(),
    runtime: z.strictObject({ location: z.literal('local'), entry: executable }).optional(),
    browserOrigins: z.array(origin).min(1).max(32).optional(),
    contributes: z.strictObject({
      views: z
        .array(
          z.strictObject({
            id: part,
            title,
            entry: fileName.refine((s) => s.startsWith('dist/') && s.endsWith('.html')),
          }),
        )
        .max(32)
        .default([]),
      primaryNavigation: z
        .strictObject({ view: part, defaultVisible: z.boolean().optional() })
        .optional(),
      startup: z.literal(true).optional(),
      projectMenu: z.strictObject({ view: part, label: title }).optional(),
      search: z
        .strictObject({
          label: title,
          view: part,
          icon: z.enum(['file', 'folder', 'mail', 'message']).optional(),
        })
        .optional(),
      notifications: z.strictObject({ view: part }).optional(),
      library: z
        .strictObject({
          label: title,
          references: z.literal(true).optional(),
          linkOrigins: z.array(origin).min(1).max(8).optional(),
        })
        .optional(),
      tasks: z.strictObject({ label: title, openLabel: title.optional() }).optional(),
      connections: z
        .array(z.string().regex(/^[a-z][a-z0-9.-]{1,44}$/))
        .min(1)
        .max(32)
        .optional(),
      skills: z
        .array(fileName.refine((s) => /^skills\/[a-z0-9-]+$/.test(s)))
        .max(64)
        .default([]),
      mcpServers: z.array(mcp).max(16).default([]),
    }),
    permissions: z.array(permission).max(32).default([]),
  })
  .superRefine(({ id, runtime, browserOrigins, contributes: c, permissions }, ctx) => {
    const error = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (
      !c.skills.length &&
      !c.views.length &&
      !c.mcpServers.length &&
      !c.connections &&
      !c.library &&
      !c.tasks
    )
      error('需要提供页面、Skill、MCP 服务或数据来源');
    if (c.startup && !runtime) error('启动事件需要应用后端');
    if (
      c.projectMenu &&
      (!permissions.includes('projects') || !c.views.some((v) => v.id === c.projectMenu?.view))
    )
      error('项目菜单需要项目权限和已登记的页面');
    if (c.library?.references && !permissions.includes('agent.files'))
      error('资料引用需要 agent.files 权限');
    if (c.search && !c.views.some((v) => v.id === c.search?.view))
      error('搜索需要指向已登记的页面');
    if (c.notifications && !c.views.some((v) => v.id === c.notifications?.view))
      error('通知需要指向已登记的页面');
    for (const name of ['tasks', 'notifications', 'library', 'search', 'connections'] as const) {
      const permission = name === 'connections' ? 'connections.provide' : name;
      if (c[name] && (!runtime || !permissions.includes(permission)))
        error('数据来源需要应用后端及授权 ' + permission);
    }
    if (permissions.some((p) => p.startsWith('connections:' + id + '/'))) error('应用不能连接自身');
    if (
      !!browserOrigins !== permissions.includes('browser.session') ||
      (browserOrigins && !runtime)
    )
      error('浏览器会话需要后端、明确的站点和权限');
    if (c.primaryNavigation && !c.views.some((v) => v.id === c.primaryNavigation?.view))
      error('主导航需要指向已登记的页面');
    const managed = c.mcpServers.filter((s) => 'managed' in s);
    if (managed.length > 1 || (managed.length && !runtime))
      error('一个应用后端可以托管一个 MCP 服务');
    for (const ids of [
      c.views.map((v) => v.id),
      c.mcpServers.map((m) => m.id),
      c.skills,
      c.connections ?? [],
      browserOrigins ?? [],
      c.library?.linkOrigins ?? [],
      permissions,
    ]) {
      if (new Set(ids).size !== ids.length) error('清单中存在重复条目');
    }
  });
export type AppManifest = z.output<typeof manifest>;
export type McpServer = AppManifest['contributes']['mcpServers'][number];

export function validateFiles(files: ReadonlyMap<string, Uint8Array>) {
  const data = files.get('dela.app.json');
  if (!data || data.byteLength > 65536) throw new Error('缺少有效的 dela.app.json');
  const app = manifest.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)));
  const c = app.contributes;
  const paths = [
    app.runtime?.entry,
    app.icon,
    ...c.views.map((v) => v.entry),
    ...c.skills.map((p) => p + '/SKILL.md'),
    ...c.mcpServers.map((m) => ('entry' in m ? m.entry : undefined)),
  ];
  for (const path of paths)
    if (path && !files.get(path)?.byteLength) throw new Error('缺少应用文件 ' + path);
  return app;
}
