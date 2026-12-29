import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import type { TaskStatus, SubagentDetails } from '../protocol/agent';
import { SUBAGENT_LIMIT } from '../protocol/capabilities';
import { hostPorts } from '../ports';
import { createLogger } from '../observability';
import { live } from './session/live';
import { encodeMeta } from './session/message-meta';
import { insertChildSession, row } from './session/store';
import { appendBeforeStart, taskRunning, trackTask, type TaskParent } from './tasks';

const LIMIT_KEY = 'subagent-limit';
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

const subagentLog = createLogger('agent.subagent');
let running = 0;

function checkLimit(parentId: string) {
  const limit = readSubagentLimit();
  if (running >= limit) {
    subagentLog.warn('subagent.limit_reached', {
      sessionId: parentId,
      data: { running, limit },
    });
    throw new Error(
      `Concurrent subagent limit reached (${limit}). Wait for a running task to finish.`,
    );
  }
}

const appendInput = z.strictObject({
  taskId: z.string().min(1),
  content: z.string().trim().min(1),
});

export function subagentTools(
  parent: TaskParent,
  cwd: string,
  runSubagent: RunSubagent,
): ToolDefinition[] {
  function startBackground(taskId: string, label: string, prompt: string) {
    running += 1;
    const startedAt = Date.now();
    const abort = new AbortController();
    subagentLog.info('subagent.spawn', {
      sessionId: parent.id,
      data: { taskId, background: true, running },
    });
    trackTask(
      {
        id: taskId,
        parent,
        kind: 'subagent',
        label,
        stop: () => abort.abort(),
        pendingInstructions: [],
      },
      runSubagent(taskId, prompt, abort.signal)
        .then((result) => {
          subagentLog[result.status === 'failed' ? 'warn' : 'info']('subagent.end', {
            sessionId: parent.id,
            durationMs: Date.now() - startedAt,
            data: { taskId, background: true, status: result.status, error: result.error },
          });
          return result;
        })
        .finally(() => (running -= 1)),
    );
  }

  function receipt(taskId: string, mode: 'activated' | 'steered') {
    return {
      content: [
        {
          type: 'text' as const,
          text: `taskId: ${taskId}\n\n${mode === 'steered' ? 'Added to the current turn.' : 'Running in the background.'} Completion will be reported.`,
        },
      ],
      details: { taskId, status: 'running', background: true } satisfies SubagentDetails,
    };
  }

  return [
    {
      name: 'task',
      label: 'task',
      exposure: 'model-only',
      description: `Delegate a new task to an agent with its own conversation and the same working directory.
Provide context, deliverables, and editable files. Assign separate files to parallel tasks.
Set background to return early. Use task_append with the returned taskId to continue or steer this child.`,
      parameters: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            minLength: 1,
            description: 'Short task title shown to the user.',
          },
          prompt: { type: 'string', minLength: 1, description: 'Task instructions.' },
          background: { type: 'boolean', description: 'Return before the task finishes.' },
        },
        required: ['description', 'prompt'],
        additionalProperties: false,
      } as unknown as ToolDefinition['parameters'],
      async execute(
        _id,
        params: { description: string; prompt: string; background?: boolean },
        signal,
        onUpdate,
      ) {
        signal?.throwIfAborted();
        checkLimit(parent.id);
        const taskId = insertChildSession(row(parent.id), params.description, cwd);
        if (params.background) {
          startBackground(taskId, params.description, params.prompt);
          return receipt(taskId, 'activated');
        }
        running += 1;
        const startedAt = Date.now();
        subagentLog.info('subagent.spawn', {
          sessionId: parent.id,
          data: { taskId, background: false, running },
        });
        try {
          onUpdate?.({
            content: [],
            details: { taskId, status: 'running' } satisfies SubagentDetails,
          });
          const result = await runSubagent(taskId, params.prompt, signal);
          subagentLog[result.status === 'failed' ? 'warn' : 'info']('subagent.end', {
            sessionId: parent.id,
            durationMs: Date.now() - startedAt,
            data: { taskId, background: false, status: result.status, error: result.error },
          });
          const final: SubagentDetails = { taskId, status: result.status, reply: result.reply };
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
    },
    {
      name: 'task_append',
      label: 'task_append',
      exposure: 'model-only',
      executionMode: 'sequential',
      description:
        'Send content to your existing subagent by taskId. A running child incorporates it in the current turn. An idle child resumes in the background with its own history and the same taskId. Returns an acknowledgement. The final reply arrives separately.',
      parameters: z.toJSONSchema(appendInput, { io: 'input' }) as ToolDefinition['parameters'],
      async execute(_id, input, signal) {
        signal?.throwIfAborted();
        const { taskId, content } = appendInput.parse(input);
        let child;
        try {
          child = row(taskId);
        } catch {
          throw new Error(`Subagent not found: ${taskId}`);
        }
        if (child.parent_id !== parent.id || child.sidechat_start || child.archived)
          throw new Error(`Subagent not found: ${taskId}`);
        if (appendBeforeStart(taskId, content)) {
          subagentLog.info('subagent.append', {
            sessionId: parent.id,
            data: { taskId, mode: 'queued_before_start' },
          });
          return receipt(taskId, 'steered');
        }
        const entry = live.get(taskId);
        if (entry?.run || taskRunning(taskId)) {
          if (!entry?.run || entry.run.finishing || entry.run.cancelled)
            throw new Error('The subagent is finishing. Retry after it settles.');
          await entry.session.steer(encodeMeta({ turnId: entry.run.id, body: content }) + content);
          subagentLog.info('subagent.append', {
            sessionId: parent.id,
            data: { taskId, mode: 'steered' },
          });
          return receipt(taskId, 'steered');
        }
        checkLimit(parent.id);
        subagentLog.info('subagent.append', {
          sessionId: parent.id,
          data: { taskId, mode: 'resumed' },
        });
        startBackground(taskId, child.title, content);
        return receipt(taskId, 'activated');
      },
    },
  ];
}
