import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';
import type { TabId } from '../../core/protocol/workbench';

/** 一个终端标签对应一个 PTY；项目 id 与终端 id 都随布局持久化。 */
export function terminalTabId(projectId: string, terminalId: string): TabId {
  return `terminal:${projectId}:${terminalId}`;
}

export function parseTerminalTabId(
  tabId: string,
): { projectId: string; terminalId: string } | null {
  if (!tabId.startsWith('terminal:')) return null;
  const parts = tabId.slice('terminal:'.length).split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { projectId: parts[0], terminalId: parts[1] };
}

export interface TerminalSession {
  id: string;
  title: string;
  buffer: string;
  sequence: number;
  exitCode: number | null;
}

export type TerminalEvent =
  | { type: 'data'; projectId: string; id: string; sequence: number; data: string }
  | { type: 'exit'; projectId: string; id: string; sequence: number; exitCode: number };

const id = z.uuid();
const size = z.number().int().min(1).max(1000);

export const terminalContract = defineContract(
  'terminal',
  {
    list: { input: id, output: z.custom<TerminalSession[]>() },
    create: { input: z.object({ projectId: id, id }), output: z.custom<TerminalSession>() },
    write: { input: z.object({ id, data: z.string().max(2_000_000) }), output: z.void() },
    ack: {
      input: z.object({ id, bytes: z.number().int().min(1).max(10_000_000) }),
      output: z.void(),
    },
    resize: { input: z.object({ id, cols: size, rows: size }), output: z.void() },
    close: { input: id, output: z.void() },
  },
  { event: z.custom<TerminalEvent>() },
);
