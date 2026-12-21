// 内置工具登记与开关。基础读写工具不可关闭，模块工具按本地会话加载。
import { z } from 'zod';
import type { AgentCapabilityView } from '@dela-agent/platform/protocol/capabilities';
import { hostPorts } from '@dela-agent/platform/ports';
import type { HarnessToolDescriptor } from '../harness/contracts';
import type { Operation } from './domain-tools';

type BuiltinTool = Omit<AgentCapabilityView, 'enabled' | 'lockedReason'> &
  Operation &
  Pick<HarnessToolDescriptor, 'requiredSkill'>;
const registeredTools: BuiltinTool[] = [];

export function registerBuiltinTool(tool: BuiltinTool): void {
  registeredTools.push(tool);
  const { name, label, domain, domainLabel } = tool;
  tools.push({
    name,
    label,
    get description() {
      return tool.description;
    },
    domain,
    domainLabel,
  });
}

export function builtinToolDefinitions(): readonly BuiltinTool[] {
  return registeredTools;
}

const KEY = 'tools-disabled';
const DEFAULT_DISABLED = ['web_search', 'read_document'];
export const MINIMAL_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'write',
  'edit',
  'bash',
  'skill',
]);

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
    name: 'skill',
    label: '加载技能',
    description: '按需读取已启用的 Skill 指令与配套工具',
    domain: 'core',
    domainLabel: '基础',
  },
  {
    name: 'run_code',
    label: '代码编排',
    description: '在隔离的 QuickJS 沙箱中批量编排并行读取、过滤大输出与多步工具调用',
    domain: 'code',
    domainLabel: '代码编排',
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
    description: '派出上下文独立的子 Agent 并行处理子任务，可在后台运行',
    domain: 'subagent',
    domainLabel: '子 Agent',
  },
].map((tool) =>
  MINIMAL_TOOLS.has(tool.name) ? { ...tool, lockedReason: 'Agent 最小工具集，不可关闭' } : tool,
);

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
