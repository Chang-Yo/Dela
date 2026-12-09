/**
 * 子 Agent（task 工具）：在父会话的目录下另开一个历史为空的会话，工具与父会话相同（不含 task），
 * 只把最终回复交回父会话。同时运行的子 Agent 数全应用合计，超出直接报错，不排队。
 */
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import type { TaskStatus, SubagentDetails } from '../protocol/agent';
import { hostPorts } from '../ports';
import { sessionRunning } from './session/live';
import { insertSubagentSession, row } from './session/store';
import { taskRunning, trackTask, type TaskParent } from './tasks';

const LIMIT_KEY = 'subagent-limit';
const SUBAGENT_LIMIT = { min: 1, max: 16, default: 4 };
const limitSchema = z.number().int().min(SUBAGENT_LIMIT.min).max(SUBAGENT_LIMIT.max);

export function readSubagentLimit(): number {
  const found = hostPorts()
    .database()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(LIMIT_KEY) as { value: string } | undefined;
  const parsed = limitSchema.safeParse(found ? Number(found.value) : undefined);
  return parsed.success ? parsed.data : SUBAGENT_LIMIT.default;
}

export function setSubagentLimit(value: unknown): number {
  const limit = limitSchema.parse(value);
  hostPorts()
    .database()
    .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
    .run(LIMIT_KEY, String(limit));
  return limit;
}

export interface SubagentResult {
  status: Exclude<TaskStatus, 'running'>;
  reply: string | null;
  error?: string;
}

export type RunSubagent = (
  id: string,
  prompt: string,
  signal: AbortSignal | undefined,
) => Promise<SubagentResult>;

let running = 0;

const DESCRIPTION = `Delegate an independent task. Subagents share the working directory and tools, but cannot delegate or see this conversation.
Give the subagent the context, deliverable, and files it may edit. Parallel calls must edit separate files.
Pass taskId to resume a subagent. Set background to return immediately and receive the result on completion. For large conversation summaries, delegate the reading with session_read.`;

export function taskTool(
  parent: TaskParent,
  cwd: string,
  runSubagent: RunSubagent,
): ToolDefinition {
  return {
    name: 'task',
    label: 'task',
    description: DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        description: {
          type: 'string',
          description: 'Short task title shown to the user.',
        },
        prompt: { type: 'string', description: 'Task instructions.' },
        taskId: {
          type: 'string',
          description: 'ID of a subagent to resume.',
        },
        background: {
          type: 'boolean',
          description: 'Return before the task finishes.',
        },
      },
      required: ['description', 'prompt'],
    } as unknown as ToolDefinition['parameters'],
    async execute(
      _id,
      params: {
        description: string;
        prompt: string;
        taskId?: string;
        background?: boolean;
      },
      signal,
      onUpdate,
    ) {
      const limit = readSubagentLimit();
      if (running >= limit)
        throw new Error(
          `Concurrent subagent limit reached (${limit}). Wait for a running task to finish.`,
        );
      if (params.taskId) {
        let owner: string | null = null;
        try {
          owner = row(params.taskId).parent_id;
        } catch {
          // 不存在的 taskId 与别人的子 Agent 一样报错。
        }
        if (owner !== parent.id) throw new Error(`Subagent not found: ${params.taskId}`);
        if (taskRunning(params.taskId) || sessionRunning(params.taskId))
          throw new Error('Subagent is still running.');
      }
      const taskId = params.taskId ?? insertSubagentSession(parent.id, params.description, cwd);
      running += 1;
      if (params.background) {
        const abort = new AbortController();
        trackTask(
          {
            id: taskId,
            parent,
            kind: 'subagent',
            label: params.description,
            stop: () => abort.abort(),
          },
          runSubagent(taskId, params.prompt, abort.signal).finally(() => (running -= 1)),
        );
        return {
          content: [
            {
              type: 'text',
              text: `taskId: ${taskId}\n\nRunning in the background. Completion will be reported.`,
            },
          ],
          details: {
            taskId,
            status: 'running',
            background: true,
          } satisfies SubagentDetails,
        };
      }
      try {
        // 先交出 taskId：运行中的子 Agent 也能从父会话打开。
        onUpdate?.({
          content: [],
          details: { taskId, status: 'running' } satisfies SubagentDetails,
        });
        const result = await runSubagent(taskId, params.prompt, signal);
        const final: SubagentDetails = {
          taskId,
          status: result.status,
          reply: result.reply,
        };
        const text =
          result.status === 'completed'
            ? (result.reply ?? 'No final reply.')
            : result.status === 'stopped'
              ? `Subagent stopped.${result.reply ? ` Last reply:\n${result.reply}` : ''}`
              : `Subagent failed: ${result.error ?? 'Unknown error'}`;
        return {
          content: [{ type: 'text', text: `taskId: ${taskId}\n\n${text}` }],
          details: final,
          ...(result.status === 'completed' ? {} : { isError: true }),
        };
      } finally {
        running -= 1;
      }
    },
  };
}
