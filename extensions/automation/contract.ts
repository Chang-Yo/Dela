import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';

const minuteOfDay = z.number().int().min(0).max(1439);
const days = z.array(z.number().int().min(1).max(7)).min(1);
export const triggerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('interval'), minutes: z.number().int().positive().max(525600) }),
  z.object({ kind: z.literal('daily'), minuteOfDay }),
  z.object({ kind: z.literal('weekdays'), minuteOfDay }),
  z.object({ kind: z.literal('weekly'), days, minuteOfDay }),
  z.object({ kind: z.literal('notification'), sources: z.array(z.string().min(1)).min(1) }),
]);
export type Trigger = z.infer<typeof triggerSchema>;
export const taskSchema = z.object({
  name: z.string().trim().min(1),
  prompt: z.string().trim().min(1),
  providerId: z.string().min(1),
  model: z.string().min(1),
  effort: z.string().nullable(),
  trigger: triggerSchema,
  notify: z.boolean(),
  push: z.boolean(),
  isolated: z.boolean(),
  projectId: z.uuid().nullable().default(null),
});
export type TaskSettings = z.infer<typeof taskSchema>;
export interface AutomationTask extends TaskSettings {
  id: string;
  enabled: boolean;
  nextAt: number | null;
}
export interface AutomationRun {
  id: string;
  sessionId: string;
  taskId: string;
  startedAt: number;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  error: string | null;
}
export interface AutomationState {
  tasks: AutomationTask[];
  runs: AutomationRun[];
}
const state = z.custom<AutomationState>();
const id = z.string().uuid();
export const automationContract = defineContract(
  'automation',
  {
    state: { input: z.undefined(), output: state },
    save: { input: z.object({ id: id.optional(), settings: taskSchema }), output: state },
    enable: { input: z.object({ id, enabled: z.boolean() }), output: state },
    remove: { input: id, output: state },
    run: { input: id, output: state },
  },
  { state },
);

declare module '../../src/app/module' {
  interface NavTargets {
    automation: { taskId?: string; sessionId?: string };
  }
}
