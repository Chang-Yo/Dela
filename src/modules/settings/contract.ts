// 设置契约：偏好、条款接受记录、导出本机数据与缓存清理。偏好的事实在主进程数据库。
import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';
import { isAccelerator, isShortcutActionId, type KeybindingOverrides } from './keybindings';

export * from './keybindings';

export type ThemePreference = 'system' | 'light' | 'dark';

export type IconPreference = 'white' | 'black';

export const zoomLevels = [0.9, 1, 1.1, 1.25, 1.5] as const;
export type ZoomPreference = (typeof zoomLevels)[number];

export const fontSizeMin = 12;
export const fontSizeMax = 20;
export const fontSizeDefault = 16;
export const editorFontSizeMin = 10;
export const editorFontSizeMax = 32;
export const editorFontSizeDefault = 14;
export const fontFamilySchema = z.string().trim().max(128);
export const editorFontSizeSchema = z.int().min(editorFontSizeMin).max(editorFontSizeMax);

export const legalLinks = {
  terms: 'https://dela.changyo.me/terms',
  privacy: 'https://dela.changyo.me/privacy',
} as const;

/** 条款实质修订日期；全文托管在官网，仅实质性法律变更时更新以触发重签。 */
export const legalRevisions = {
  terms: '2026-12-29',
  privacy: '2026-12-29',
} as const;

/** Agent 任务（Run 终态）的系统提醒偏好；failed 默认开、completed 默认关（低干扰）。 */
export interface TaskNotificationPrefs {
  completed: boolean;
  failed: boolean;
}

export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'shortcuts'
  | 'notifications'
  | 'providers'
  | 'capabilities'
  | 'commands'
  | 'skills'
  | 'mcp'
  | 'connections'
  | 'campusPrefs'
  | 'workspaceStorage'
  | 'remotes'
  | 'archived'
  | 'browser'
  | 'demos'
  | 'about';

export const settingsSectionLabels: Record<SettingsSectionId, string> = {
  general: '常规',
  appearance: '外观',
  shortcuts: '快捷键',
  notifications: '通知',
  providers: '模型服务',
  capabilities: '内置能力',
  commands: '指令与提示',
  skills: 'Skills',
  mcp: 'MCP',
  connections: '账号与连接',
  campusPrefs: '服务偏好',
  workspaceStorage: '项目与数据',
  remotes: '远程主机',
  archived: '已归档对话',
  browser: '浏览器',
  demos: '功能演示',
  about: '关于',
};

export type BackupResult =
  /** skipped 是没复制成功的顶层条目名；原因不止被占用，所以只回报名字，不断言原因。 */
  | { status: 'exported'; path: string; skipped: string[] }
  | { status: 'cancelled' }
  /** 选定的位置不能用（例如落在 Dela 自己的数据目录里），reason 直接给用户看。 */
  | { status: 'failed'; reason: string };

export interface CacheClearResult {
  freed: number;
  /** 有文件被占住没能删掉：Chromium 继续用它们，重启应用后可再清一次。 */
  blocked: boolean;
}

export const themeSchema = z.enum(['system', 'light', 'dark']);
export const wallpaperPresets = ['plain', 'dawn', 'tide', 'grove', 'dusk'] as const;
export const wallpaperMaxLength = 2 * 1024 * 1024;
export const customWallpaperSchema = z.object({
  src: z
    .string()
    .max(wallpaperMaxLength)
    .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/),
});
export const wallpaperSchema = z.union([z.enum(wallpaperPresets), customWallpaperSchema]);
export type Wallpaper = z.infer<typeof wallpaperSchema>;
export const iconSchema = z.enum(['white', 'black']);
export const zoomSchema = z.literal(zoomLevels);
export const taskNotificationsSchema = z.object({ completed: z.boolean(), failed: z.boolean() });
export const proxySchema = z
  .object({
    mode: z.enum(['off', 'auto', 'manual']),
    url: z.string().trim().max(2000),
  })
  .transform(({ mode, url }, ctx) => {
    if (!url && mode !== 'manual') return { mode, url };
    const hasScheme = url.includes('://');
    const address = hasScheme ? url : `http://${url}`;
    const parsed = URL.parse(address);
    if (
      !parsed ||
      (!hasScheme && !/:\d+\/?$/.test(url)) ||
      !/^https?:\/\/[^\s/?#@\\;,=%*]+\/?$/i.test(address) ||
      /:\/?$/.test(address) ||
      parsed.port === '0'
    ) {
      ctx.addIssue({
        code: 'custom',
        message: '请填写不含账号、密码和路径的 HTTP 或 HTTPS 代理地址',
      });
      return z.NEVER;
    }
    return { mode, url: parsed.origin };
  });
export type ProxySettings = z.infer<typeof proxySchema>;
const featureStateSchema = z.object({ enabled: z.boolean(), available: z.boolean() });
export const feedbackTypes = ['bug', 'suggestion', 'other'] as const;
export const screenshotPrefix = 'data:image/jpeg;base64,';
export const screenshotMaxLength = screenshotPrefix.length + ((300 * 1024) / 3) * 4;
export const feedbackStatus = z.enum(['pending', 'processing', 'resolved']);
const feedbackInput = z.object({
  receipt: z.uuidv4(),
  type: z.enum(feedbackTypes),
  content: z.string().trim().min(1).max(2000),
  contact: z.string().trim().max(100),
  images: z.array(z.string().startsWith(screenshotPrefix).max(screenshotMaxLength)).max(5),
});
export type FeedbackInput = z.infer<typeof feedbackInput>;
export interface FeedbackItem {
  id: number;
  type: FeedbackInput['type'];
  content: string;
  status: z.infer<typeof feedbackStatus>;
  createdAt: number;
  reply: string;
  replyUpdatedAt: number;
  replyReadAt: number;
}
const feedbackUpdate = z.object({
  id: z.int().positive(),
  status: feedbackStatus,
  newReply: z.boolean(),
});
export type FeedbackUpdate = z.infer<typeof feedbackUpdate>;
// 键须是目录内的动作 id（未知 id 报错而不是静默丢弃）；值要么是 null（显式解绑），要么是合法键位串。
export const keybindingOverridesSchema = z.record(
  z.string().refine(isShortcutActionId),
  z.union([z.null(), z.string().refine(isAccelerator)]),
);

export const settingsContract = defineContract('settings', {
  theme: { input: z.undefined(), output: z.custom<ThemePreference>() },
  setTheme: { input: themeSchema, output: z.custom<ThemePreference>() },
  wallpaper: { input: z.undefined(), output: wallpaperSchema },
  customWallpaper: { input: z.undefined(), output: customWallpaperSchema.nullable() },
  setWallpaper: { input: wallpaperSchema, output: z.void() },
  /** 图标偏好只持久化；窗口与任务栏图标在下次启动创建窗口时生效。 */
  icon: { input: z.undefined(), output: z.custom<IconPreference>() },
  setIcon: { input: iconSchema, output: z.custom<IconPreference>() },
  zoom: { input: z.undefined(), output: z.custom<ZoomPreference>() },
  setZoom: { input: zoomSchema, output: z.custom<ZoomPreference>() },
  /** 字号由渲染端设到根元素 font-size 生效，主进程只取整、夹到范围内并持久化。 */
  fontSize: { input: z.undefined(), output: z.number() },
  setFontSize: { input: z.number(), output: z.number() },
  contentFont: { input: z.undefined(), output: fontFamilySchema },
  setContentFont: { input: fontFamilySchema, output: fontFamilySchema },
  codeFont: { input: z.undefined(), output: fontFamilySchema },
  setCodeFont: { input: fontFamilySchema, output: fontFamilySchema },
  editorFontSize: { input: z.undefined(), output: editorFontSizeSchema },
  setEditorFontSize: { input: editorFontSizeSchema, output: editorFontSizeSchema },
  openAtLogin: { input: z.undefined(), output: z.boolean() },
  setOpenAtLogin: { input: z.boolean(), output: z.boolean() },
  usageStatistics: { input: z.undefined(), output: featureStateSchema },
  setUsageStatistics: { input: z.boolean(), output: featureStateSchema },
  openWithMenu: { input: z.undefined(), output: featureStateSchema },
  setOpenWithMenu: { input: z.boolean(), output: featureStateSchema },
  submitFeedback: { input: feedbackInput, output: z.number() },
  feedbackHistory: { input: z.undefined(), output: z.custom<FeedbackItem[]>() },
  feedbackImages: { input: z.int().positive(), output: feedbackInput.shape.images },
  readFeedbackReply: {
    input: z.object({ id: z.int().positive(), replyUpdatedAt: z.int().positive() }),
    output: z.void(),
  },
  refreshFeedback: {
    input: z.boolean(),
    output: z.array(feedbackUpdate),
  },
  taskNotifications: { input: z.undefined(), output: z.custom<TaskNotificationPrefs>() },
  setTaskNotifications: {
    input: taskNotificationsSchema,
    output: z.custom<TaskNotificationPrefs>(),
  },
  /** 只存用户改过的动作，null 表示显式解绑；写入是部分合并。 */
  keybindings: { input: z.undefined(), output: z.custom<KeybindingOverrides>() },
  setKeybindings: { input: keybindingOverridesSchema, output: z.custom<KeybindingOverrides>() },
  resetKeybindings: { input: z.undefined(), output: z.custom<KeybindingOverrides>() },
  instruction: { input: z.undefined(), output: z.string() },
  setInstruction: { input: z.string(), output: z.string() },
  agentProxy: { input: z.undefined(), output: proxySchema },
  setAgentProxy: { input: proxySchema, output: proxySchema },
  /** 条款接受记录只追加；revision 取自 legalRevisions，实质性条款更新时升版。 */
  recordConsent: {
    input: z.undefined(),
    output: z.void(),
  },
  /** 只在条款接受页使用：拒绝条款的用户也要能先把自己的数据拿走。 */
  exportData: { input: z.undefined(), output: z.custom<BackupResult>() },
  cacheSize: { input: z.undefined(), output: z.number() },
  clearCache: { input: z.undefined(), output: z.custom<CacheClearResult>() },
  logInfo: {
    input: z.undefined(),
    output: z.object({
      directory: z.string(),
      channel: z.enum(['dev', 'stable']),
      level: z.enum(['debug', 'info', 'warn', 'error', 'fatal']),
    }),
  },
  openLogDirectory: { input: z.undefined(), output: z.void() },
});

declare module '../../app/module' {
  interface NavTargets {
    settings: { section: SettingsSectionId };
  }
}
