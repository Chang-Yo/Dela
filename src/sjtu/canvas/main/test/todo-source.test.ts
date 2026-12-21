import { describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, openDatabase } from '@dela/harness/database';
import { provideTestHostPorts } from '@dela/harness/testing';
import { tasksModule } from '../../../../modules/tasks';
import { canvasTodoStatus } from '../todo-source';
import { refreshAssignmentsTool } from '../agent/skill/scripts/refresh-assignments';
import { queryAssignmentsTool } from '../agent/skill/scripts/query-assignments';

vi.mock('../credentials', () => ({ loadCanvasToken: () => 'test-only' }));
vi.mock('../api', () => ({
  getCanvasState: () => ({ connected: true }),
  listTodoCanvasCourses: async () => [{ id: 1, name: '示例课程' }],
  listTodoCanvasAssignments: async () => [{ id: 2, name: '课程作业' }],
}));

it('未加载待办扩展，Canvas 技能仍能同步并重新读取课程作业', async () => {
  provideTestHostPorts({ database: getDatabase });
  openDatabase([tasksModule]);
  try {
    await expect(refreshAssignmentsTool.execute({})).resolves.toMatchObject({
      total: 1,
      error: null,
    });
    openDatabase([tasksModule]);
    expect(queryAssignmentsTool.execute({ courseId: 1 })).toMatchObject({
      items: [{ title: '课程作业', source: 'canvas' }],
    });
  } finally {
    closeDatabase();
  }
});

describe('Canvas 作业完成事实', () => {
  it('缺少提交数据不猜测未完成', () => {
    expect(canvasTodoStatus({}).status).toBe('unknown');
  });
  it('有成绩或零分不等于已提交', () => {
    expect(
      canvasTodoStatus({ submission: { workflow_state: 'graded', score: 0, submitted_at: null } }),
    ).toEqual({ status: 'open', statusLabel: '未完成' });
  });
  it('已提交、待批阅与已批改都算完成，说法各自保留', () => {
    expect(canvasTodoStatus({ submission: { workflow_state: 'submitted' } })).toEqual({
      status: 'done',
      statusLabel: '已提交',
    });
    expect(canvasTodoStatus({ submission: { workflow_state: 'pending_review' } }).status).toBe(
      'done',
    );
    expect(
      canvasTodoStatus({
        submission: { workflow_state: 'graded', submitted_at: '2026-09-21T00:00:00Z' },
      }),
    ).toEqual({ status: 'done', statusLabel: '已批改' });
  });
  it('教师要求重交时不能继续显示完成', () => {
    expect(
      canvasTodoStatus({
        submission: { redo_request: true, submitted_at: '2026-09-21T00:00:00Z' },
      }),
    ).toEqual({ status: 'open', statusLabel: '需重新提交' });
  });
  it('豁免算完成，线下作业不猜测', () => {
    expect(canvasTodoStatus({ submission: { excused: true } }).status).toBe('done');
    expect(
      canvasTodoStatus({
        submission_types: ['on_paper'],
        submission: { workflow_state: 'unsubmitted' },
      }),
    ).toEqual({ status: 'unknown', statusLabel: '线下 / 无需在线提交' });
  });
});
