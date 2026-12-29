// 全局搜索 setting 入口的单一索引：每项 = 一个已实现的设置选项（含内置关键词，
// 覆盖同义词与英文），按 section 聚合后由主进程的搜索来源匹配。
import { settingsSectionLabels, type SettingsSectionId } from '../contract';

export interface SettingsSearchItem {
  id: string;
  section: SettingsSectionId;
  title: string;
  keywords: string[];
}

const settingsSearchItems: SettingsSearchItem[] = [
  {
    id: 'nav-entries',
    section: 'general',
    title: '导航入口',
    keywords: ['通用', '侧栏', '导航', '入口', '隐藏', '显示', 'sidebar', 'nav'],
  },
  {
    id: 'open-at-login',
    section: 'general',
    title: '开机自启动',
    keywords: ['通用', '自启动', '开机', '启动', 'login', 'auto'],
  },
  {
    id: 'open-with-menu',
    section: 'general',
    title: '在 Dela 中打开',
    keywords: ['通用', '右键', '菜单', '资源管理器', '上下文菜单', 'explorer', 'context menu'],
  },
  {
    id: 'feedback',
    section: 'general',
    title: '提交反馈建议',
    keywords: ['反馈', '意见', '故障', '历史', 'bug', 'feedback'],
  },
  {
    id: 'usage-statistics',
    section: 'about',
    title: '使用统计',
    keywords: ['隐私', '活跃设备', '日活', '数据收集', '上报', 'Cloudflare', 'analytics'],
  },
  {
    id: 'browser-open-links',
    section: 'browser',
    title: '默认在内置浏览器打开链接',
    keywords: ['系统浏览器', '网页', '外链', '网址', 'browser'],
  },
  {
    id: 'browser-search-engine',
    section: 'browser',
    title: '搜索引擎',
    keywords: ['网页', '搜索', '必应', '百度', 'bing', 'baidu', 'google', 'browser'],
  },
  {
    id: 'browser-language',
    section: 'browser',
    title: '网页首选语言',
    keywords: ['中文', '英文', '网页', 'language', 'Accept-Language'],
  },
  {
    id: 'browser-downloads',
    section: 'browser',
    title: '下载文件夹',
    keywords: ['浏览器', '下载位置', '保存路径', '文件夹', 'download'],
  },
  {
    id: 'browser-acceleration',
    section: 'browser',
    title: '图形硬件加速',
    keywords: ['图像加速', '显卡', '渲染', 'GPU'],
  },
  {
    id: 'browser-proxy',
    section: 'general',
    title: '浏览器代理',
    keywords: ['网络', '系统代理', '直连', '手动', 'HTTP', 'HTTPS', 'proxy'],
  },
  {
    id: 'browser-cache',
    section: 'browser',
    title: '网页缓存',
    keywords: ['浏览器', '清除', '清理缓存', 'cache'],
  },
  {
    id: 'browser-sites',
    section: 'browser',
    title: '网站数据',
    keywords: [
      '登录状态',
      '保持登录',
      '重启',
      '按站点清理',
      '清除网站数据',
      '域名',
      'Cookie',
      '本地存储',
    ],
  },
  {
    id: 'browser-data',
    section: 'browser',
    title: '全部浏览数据',
    keywords: ['网页', '清除', 'Cookie', '登录状态', '缓存', 'browser'],
  },
  {
    id: 'message-alerts',
    section: 'notifications',
    title: '新消息提醒',
    keywords: ['通知', '提醒', '消息', '弹窗', '桌面通知', 'notify'],
  },
  {
    id: 'notify-run-failed',
    section: 'notifications',
    title: '任务失败时提醒',
    keywords: ['通知', '任务', '失败', 'agent', '提醒', '错误'],
  },
  {
    id: 'notify-run-completed',
    section: 'notifications',
    title: '任务完成时提醒',
    keywords: ['通知', '任务', '完成', 'agent', '提醒'],
  },
  {
    id: 'snooze',
    section: 'notifications',
    title: '暂停通知',
    keywords: ['通知', '暂停', '免打扰', '静音', 'snooze'],
  },
  {
    id: 'magpie-plugin',
    section: 'providers',
    title: 'magpie 插件',
    keywords: ['插件', 'magpie', 'plugin', '模型', 'MCP'],
  },
  {
    id: 'check-update',
    section: 'general',
    title: '软件更新',
    keywords: ['通用', '更新', '升级', '版本', '检查更新', 'update', 'upgrade'],
  },
  {
    id: 'cache-usage',
    section: 'workspaceStorage',
    title: '缓存占用',
    keywords: ['缓存', '清理', '清除', '空间', '占用', '磁盘', 'cache'],
  },
  {
    id: 'runtime-logs',
    section: 'workspaceStorage',
    title: '运行日志',
    keywords: [
      '项目与数据',
      '存储',
      '日志',
      '调试',
      '排障',
      '错误',
      'log',
      'logs',
      'debug',
      'diagnostics',
    ],
  },
  {
    id: 'theme',
    section: 'appearance',
    title: '主题',
    keywords: ['外观', '深色', '浅色', '暗色', '夜间', 'dark', 'light'],
  },
  {
    id: 'wallpaper',
    section: 'appearance',
    title: '壁纸',
    keywords: ['外观', '背景', '渐变', '自定义图片', 'wallpaper', 'background'],
  },
  {
    id: 'zoom',
    section: 'appearance',
    title: '页面缩放',
    keywords: ['外观', '缩放', '放大', '缩小', 'zoom'],
  },
  {
    id: 'font-size',
    section: 'appearance',
    title: '界面字号',
    keywords: ['外观', '字号', '文字大小', '字体', 'font'],
  },
  {
    id: 'content-font',
    section: 'appearance',
    title: '回复字体',
    keywords: ['外观', '聊天字体', '内容字体', '模型回复', '正文字体', 'content font'],
  },
  {
    id: 'code-font',
    section: 'appearance',
    title: '代码字体',
    keywords: ['外观', '编辑器', '等宽字体', 'code font', 'monospace'],
  },
  {
    id: 'editor-font-size',
    section: 'appearance',
    title: '编辑器字号',
    keywords: ['外观', '代码', '字体大小', 'editor font size'],
  },
  {
    id: 'icon',
    section: 'appearance',
    title: '应用图标',
    keywords: ['外观', '图标', 'logo', 'icon'],
  },
  {
    id: 'shortcuts',
    section: 'shortcuts',
    title: '快捷键',
    keywords: ['快捷键', '键位', '按键', '热键', 'shortcut', 'key', 'keybinding'],
  },
  {
    id: 'work-directory',
    section: 'workspaceStorage',
    title: '工作目录',
    keywords: ['存储', '工作区', '目录', '文件夹', '保存位置', '笔记位置', 'folder'],
  },
  {
    id: 'reset-layout',
    section: 'workspaceStorage',
    title: '布局重置',
    keywords: ['外观', '工作区', '布局', '重置', '分屏', '标签', 'reset'],
  },
  {
    id: 'archived-chats',
    section: 'archived',
    title: '已归档对话',
    keywords: ['归档', '恢复', '对话', '永久删除', '全部删除', 'archive'],
  },
  {
    id: 'providers',
    section: 'providers',
    title: '模型服务',
    keywords: ['模型', 'llm', 'ai', 'api', '提供商', '供应商', '密钥', 'key', '推理'],
  },
  {
    id: 'capability-browser_read',
    section: 'capabilities',
    title: '读取浏览器标签',
    keywords: ['网页', '内置浏览器', '网页元素', '读取权限', 'browser_read'],
  },
  {
    id: 'agent-proxy',
    section: 'general',
    title: 'Agent 代理',
    keywords: ['代理', '网络', '自动检测', 'proxy', 'http', 'https'],
  },
  // 这些能力已并入 Agent 分组；「插件」仍作为搜索同义词保留
  {
    id: 'capabilities',
    section: 'capabilities',
    title: '内置能力',
    keywords: ['插件', '能力', '工具', '开关', '权限', 'tool', 'capability'],
  },
  {
    id: 'commands',
    section: 'commands',
    title: '指令与提示',
    keywords: ['自定义指令', '插件', '指令', '提示词', 'prompt', '斜杠', '命令', 'command'],
  },
  {
    id: 'instruction',
    section: 'commands',
    title: '全局指令',
    keywords: ['插件', '指令', '附加指令', '全局指令', '长期偏好', '人格', '风格', 'instruction'],
  },
  {
    id: 'skills',
    section: 'skills',
    title: 'Skills',
    keywords: ['插件', 'skills', '技能'],
  },
  {
    id: 'mcp',
    section: 'mcp',
    title: 'MCP',
    keywords: ['插件', 'mcp', '服务器', 'server'],
  },
  {
    id: 'remote-connections',
    section: 'remotes',
    title: '远程连接',
    keywords: ['远程', 'ssh', '主机', '服务器', '连接', 'remote'],
  },
  { id: 'about', section: 'about', title: '关于', keywords: ['版本', '更新', 'credits', '关于'] },
  {
    id: 'demos',
    section: 'demos',
    title: settingsSectionLabels.demos,
    keywords: ['更新概览', '演示视频', '教程', 'demo'],
  },
  {
    id: 'privacy',
    section: 'about',
    title: '隐私条款',
    keywords: ['隐私', '数据', '安全', '条款', 'privacy'],
  },
  {
    id: 'terms',
    section: 'about',
    title: '使用条款',
    keywords: ['条款', '责任', '免责', '许可', '开源', 'terms'],
  },
];

export function registerSettingsSearch(item: SettingsSearchItem): void {
  settingsSearchItems.push(item);
}

export const settingsSectionSummaries: Record<SettingsSectionId, string> = {
  general: '开机自启动、右键菜单、网络代理、软件更新与反馈',
  appearance: '主题、壁纸、缩放、字体、字号与图标',
  shortcuts: '查看与修改快捷键',
  notifications: '系统通知、新消息与任务提醒',
  providers: 'AI 模型、API 提供商与 magpie 插件',
  capabilities: '内置 Agent 能力开关',
  commands: '全局指令与快捷指令模板',
  skills: '工作目录中的技能',
  mcp: 'MCP 服务器与工具',
  connections: '外部服务的账号与凭据连接',
  campusPrefs: '扩展服务的偏好设置',
  workspaceStorage: '工作目录、布局重置、云盘同步、本机缓存与运行日志',
  remotes: 'SSH 远程主机与连接',
  archived: '恢复或永久删除已归档对话',
  browser: '搜索引擎、语言、下载、图形加速与浏览数据',
  demos: '查看历次更新中的功能演示视频',
  about: '版本信息、使用统计、隐私条款与使用条款',
};

export function settingsSectionsMatching(query: string): SettingsSectionId[] {
  const keyword = query.trim().toLowerCase();
  const sections = Object.keys(settingsSectionLabels) as SettingsSectionId[];
  return sections.filter((section) => {
    const items = settingsSearchItems.filter((item) => item.section === section);
    const haystack = [
      settingsSectionLabels[section],
      settingsSectionSummaries[section],
      ...items.flatMap((item) => [item.title, ...item.keywords]),
    ]
      .join(' ')
      .toLowerCase();
    return !keyword || haystack.includes(keyword);
  });
}
