import type { SearchProvider } from '../../../src/modules/search';
import { hostPorts } from '@dela-agent/platform/ports';
import type { TaskSettings } from '../contract';

// 只按任务名匹配、一任务一条：运行会话不逐条注册，会话经自动化页侧栏进入。
export const automationSearch: SearchProvider = {
  id: 'automation',
  label: '自动化',
  icon: 'timer',
  search(query, limit) {
    const keyword = query.trim().toLocaleLowerCase();
    const rows = hostPorts()
      .database()
      .prepare('SELECT id, settings, enabled FROM automation_tasks')
      .all() as { id: string; settings: string; enabled: number }[];
    return rows
      .map((row) => ({
        id: row.id,
        task: JSON.parse(row.settings) as TaskSettings,
        enabled: Boolean(row.enabled),
      }))
      .filter(({ task }) => task.name.toLocaleLowerCase().includes(keyword))
      .slice(0, limit)
      .map(({ id, task, enabled }) => ({
        id,
        title: task.name,
        subtitle: enabled ? '已启用' : '已暂停',
        target: { page: 'automation' as const, taskId: id },
      }));
  },
};
