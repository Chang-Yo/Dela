import { z } from 'zod';

const part = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const appId = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/);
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
  z.enum(['workspace.export', 'workspace.pickFile', 'editor.openDocument', 'secrets', 'agent.run']),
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
    icon: fileName.refine((v) => /^assets\/.*\.(?:png|svg)$/.test(v)).optional(),
    runtime: z.strictObject({ location: z.literal('local'), entry: executable }).optional(),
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
      primaryNavigation: z.strictObject({ view: part }).optional(),
      skills: z
        .array(fileName.refine((s) => /^skills\/[a-z0-9-]+$/.test(s)))
        .max(64)
        .default([]),
      mcpServers: z.array(mcp).max(16).default([]),
    }),
    permissions: z.array(permission).max(32).default([]),
  })
  .superRefine(({ runtime, contributes: c, permissions }, ctx) => {
    const error = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (!c.skills.length && !c.views.length && !c.mcpServers.length)
      error('需要提供页面、Skill 或 MCP 服务');
    if (c.primaryNavigation && !c.views.some((v) => v.id === c.primaryNavigation?.view))
      error('主导航需要指向已登记的页面');
    const managed = c.mcpServers.filter((s) => 'managed' in s);
    if (managed.length > 1 || (managed.length && !runtime))
      error('一个应用后端可以托管一个 MCP 服务');
    for (const ids of [
      c.views.map((v) => v.id),
      c.mcpServers.map((m) => m.id),
      c.skills,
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
