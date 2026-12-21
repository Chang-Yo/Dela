import { defineModule } from '../../app/module';
import { todoSchema } from './data/schema';
import type { TaskSource } from './runtime';

export type { SourceTask, TaskSource } from './runtime';

// 外部作业与个人待办共用旧表。保留原数据归属，脚本无需加载待办页面或技能。
export const tasksModule = defineModule({ id: 'todo', schema: todoSchema });

const sources = new Map<string, TaskSource>();
export const taskSources: ReadonlyMap<string, TaskSource> = sources;

export function registerTaskSource(source: TaskSource, signal?: AbortSignal) {
  sources.set(source.id, source);
  signal?.addEventListener(
    'abort',
    () => {
      if (sources.get(source.id) === source) {
        sources.delete(source.id);
        notifyTaskSourceChange(false);
      }
    },
    { once: true },
  );
}

let sourceChanged: ((connected: boolean) => void) | undefined;

export function onTaskSourceChange(listener: (connected: boolean) => void) {
  sourceChanged = listener;
}

export function notifyTaskSourceChange(connected: boolean) {
  sourceChanged?.(connected);
}
