// 内置工具登记与开关。基础、搜索与工作区工具不可关闭，模块工具按本地会话加载。
import { z } from 'zod';
import type { AgentCapabilityView } from '../protocol/capabilities';
import { hostPorts } from '../ports';
import type { Operation } from './domain-tools';

type BuiltinTool = Omit<AgentCapabilityView, 'enabled' | 'lockedReason'> & Operation;
const registeredTools: BuiltinTool[] = [];

const LOCKED_REASONS: Record<string, string> = {
  core: 'Agent 最小工具集，不可关闭',
  search: '代码与文件检索基础能力，不可关闭',
  workspace: '工作区与资源读取基础能力，不可关闭',
};

function withLock(
  tool: Omit<AgentCapabilityView, 'enabled'>,
): Omit<AgentCapabilityView, 'enabled'> {
  const lockedReason = LOCKED_REASONS[tool.domain];
  return lockedReason ? { ...tool, lockedReason } : tool;
}

export function registerBuiltinTool(tool: BuiltinTool): void {
  registeredTools.push(tool);
  const { name, label, domain, domainLabel } = tool;
  const lockedReason = LOCKED_REASONS[domain];
  tools.push({
    name,
    label,
    get description() {
      return tool.description;
    },
    domain,
    domainLabel,
    ...(lockedReason ? { lockedReason } : {}),
  });
}

export function builtinToolDefinitions(): readonly BuiltinTool[] {
  return registeredTools;
}

const KEY = 'tools-disabled';
const DEFAULT_DISABLED = ['web_search', 'read_document'];

const tools: Omit<AgentCapabilityView, 'enabled'>[] = [
  {
    name: 'read',
    label: '读取文件',
    description: '读取文件与图片',
    domain: 'core',
    domainLabel: '基础',
  },
  {
    name: 'write',
    label: '写入文件',
    description: '创建或覆盖文件',
    domain: 'core',
    domainLabel: '基础',
  },
  {
    name: 'edit',
    label: '编辑文件',
    description: '精确替换文件中的文本',
    domain: 'core',
    domainLabel: '基础',
  },
  {
    name: 'bash',
    label: '执行命令',
    description:
      process.platform === 'darwin'
        ? '在 Bash 中执行命令和技能脚本'
        : '在 Git Bash 中执行命令和技能脚本',
    domain: 'core',
    domainLabel: '基础',
  },
  {
    name: 'grep',
    label: '搜索内容',
    description: '按内容搜索文件（ripgrep）',
    domain: 'search',
    domainLabel: '搜索',
  },
  {
    name: 'find',
    label: '查找文件',
    description: '按文件名模式查找文件',
    domain: 'search',
    domainLabel: '搜索',
  },
  {
    name: 'ls',
    label: '列出目录',
    description: '列出目录内容',
    domain: 'search',
    domainLabel: '搜索',
  },
  {
    name: 'web_search',
    label: '联网搜索',
    description: '联网搜索（需配置搜索服务，在聊天输入框左下角选择）',
    domain: 'web',
    domainLabel: '网络',
  },
  {
    name: 'browser_read',
    label: '读取浏览器标签',
    description: '允许 AI 列出和读取内置浏览器中所有已打开的网页，包括登录后的可见内容',
    domain: 'browser',
    domainLabel: '内置浏览器',
  },
  {
    name: 'web_fetch',
    label: '读取网页',
    description: '读取网页正文，转为 Markdown',
    domain: 'web',
    domainLabel: '网络',
  },
  {
    name: 'read_document',
    label: '读取文档',
    description: '上传到 MinerU 解析 PDF、Word、PowerPoint 与 Excel（需配置 MinerU Token）',
    domain: 'document',
    domainLabel: '文档',
  },
  {
    name: 'task',
    label: '派发子 Agent',
    description: '派出独立的子 Agent，可在后台运行，也能向同一个子 Agent 追加指令',
    domain: 'subagent',
    domainLabel: '子 Agent',
  },
].map(withLock);

export function readDisabledTools(): Set<string> {
  const row = hostPorts()
    .database()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(KEY) as { value: string } | undefined;
  const parsed = z.array(z.string()).safeParse(row ? JSON.parse(row.value) : DEFAULT_DISABLED);
  const names = new Set(tools.filter((tool) => !tool.lockedReason).map((tool) => tool.name));
  return new Set((parsed.success ? parsed.data : []).filter((name) => names.has(name)));
}

function writeDisabledTools(names: Set<string>) {
  hostPorts()
    .database()
    .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
    .run(KEY, JSON.stringify([...names]));
}

export function listBuiltinCapabilities(): AgentCapabilityView[] {
  const disabled = readDisabledTools();
  return tools.map((tool) => ({ ...tool, enabled: !disabled.has(tool.name) }));
}

export function setBuiltinCapabilities(names: string[], enabled: boolean): AgentCapabilityView[] {
  const disabled = readDisabledTools();
  for (const name of names) {
    const tool = tools.find((item) => item.name === name);
    if (!tool) throw new Error(`能力不存在：${name}`);
    if (tool.lockedReason) continue;
    if (enabled) disabled.delete(name);
    else disabled.add(name);
  }
  writeDisabledTools(disabled);
  return listBuiltinCapabilities();
}

export function domainTools(domain: string): string[] {
  return tools.filter((tool) => tool.domain === domain).map((tool) => tool.name);
}
