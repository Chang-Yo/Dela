// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { AgentToolResult } from '@dela-agent/platform/protocol/agent';
import { ReplyTrace } from '../ToolTimeline';
import { toolEntry } from '../tool-views';

vi.mock('@dela-internal/components/hooks/use-media-query', () => ({ useMediaQuery: () => true }));
vi.mock('../markdown', () => ({ ChatMarkdown: () => null }));
vi.mock('../review/pierre-diff', () => ({
  CodeFileCard: ({ content }: { content: string }) => <pre>{content}</pre>,
}));

it('轨迹可展开技能、匹配工具、调用结果和编排脚本内的子调用', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const results: AgentToolResult[] = [
    {
      id: 'a',
      name: 'skill',
      input: { name: 'reports' },
      finishedAt: 1,
      output: { text: 'instructions', details: { unlockedTools: ['report'] } },
    },
    {
      id: 'b',
      name: 'tool_search',
      input: { regex: 'week.*' },
      finishedAt: 2,
      output: {
        text: JSON.stringify({ hits: [{ name: 'weekly', description: '统计周报\n参数说明' }] }),
      },
    },
    {
      id: 'c',
      name: 'mcp_invoke',
      input: { tool_name: 'weekly' },
      finishedAt: 3,
      output: { text: 'weekly-result' },
    },
    {
      id: 'd',
      name: 'run_code',
      input: { description: '汇总', code: 'return 42' },
      finishedAt: 4,
      output: { text: 'summary-result' },
      children: [
        {
          id: 'd/1',
          name: 'read',
          input: { path: 'notes.txt' },
          output: { text: 'nested-preview' },
        },
        {
          id: 'd/2',
          name: 'write',
          input: {},
          output: { text: '', details: { status: 'unknown' } },
        },
        {
          id: 'd/3',
          name: 'read',
          input: {},
          output: { text: '', details: { status: 'cancelled' } },
        },
        {
          id: 'd/4',
          name: 'edit',
          input: {},
          output: { text: '', details: { outcomeUnknown: true } },
        },
        {
          id: 'd/5',
          name: 'write',
          input: { path: 'pending.txt' },
          output: { text: '', details: { status: 'unfinished' } },
        },
      ],
    },
  ];
  const expand = async (target: string) => {
    const button = [...host.querySelectorAll('button[aria-expanded]')].find((item) =>
      item.textContent?.includes(target),
    );
    expect(button).toBeDefined();
    await act(async () => (button as HTMLButtonElement).click());
  };
  try {
    await act(async () => root.render(<ReplyTrace live parts={[{ type: 'tools', results }]} />));
    for (const result of results) await expand(toolEntry(result.name).target(result).text);
    await expand('notes.txt');
    const interrupted = host.querySelectorAll('[data-slot="tool-step"][data-status="interrupted"]');
    expect(interrupted).toHaveLength(4);
    expect(interrupted[3]?.textContent).toContain('pending.txt');
    for (const value of [
      'instructions',
      '统计周报',
      'weekly-result',
      'return 42',
      'nested-preview',
      'summary-result',
    ])
      expect(host.textContent).toContain(value);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
