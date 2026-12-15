import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import type { FeedbackInput } from '../../contract';
import { settingsSchema } from '../../data/schema';
import { feedbackHistory, refreshFeedback, submitFeedback } from '../feedback';

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '3.4.4' } }));

let database: Database.Database;
const send = vi.fn<typeof fetch>();
beforeEach(() => {
  database = new Database(':memory:');
  for (const table of settingsSchema.tables) database.exec(table);
  provideTestHostPorts({ database: () => database });
  vi.stubGlobal('fetch', send.mockReset());
});
afterEach(() => {
  database.close();
  vi.unstubAllGlobals();
});

const draft: FeedbackInput = {
  receipt: '581addc2-d936-4524-873e-26e6c400ec05',
  type: 'bug',
  contact: 'demo@example.invalid',
  content: '切换周次后课表空白',
  images: [],
};

it('同一回执只保存一条历史，不返回回执或联系方式', async () => {
  send.mockResolvedValueOnce(Response.json({ id: 7 }, { status: 201 }));
  send.mockResolvedValueOnce(Response.json({ id: 7 }, { status: 201 }));
  await submitFeedback(draft);
  await submitFeedback(draft);
  const form = send.mock.calls[0]![1]!.body as FormData;
  expect(JSON.parse(String(form.get('data')))).toMatchObject({
    receipt: draft.receipt,
    content: draft.content,
  });
  expect(feedbackHistory()).toEqual([
    {
      id: 7,
      type: 'bug',
      content: draft.content,
      createdAt: expect.any(Number),
      status: 'pending',
    },
  ]);
});

it('自动和手动刷新同时完成只提醒一次，已处理后停止联网', async () => {
  await refreshFeedback(false);
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json({ id: 7 }, { status: 201 }));
  await submitFeedback(draft);
  const done = [{ id: 7, status: 'resolved' }];
  send.mockResolvedValueOnce(Response.json(done)).mockResolvedValueOnce(Response.json(done));
  const results = await Promise.all([refreshFeedback(false), refreshFeedback(true)]);
  expect(results.flat()).toEqual([7]);
  expect(send.mock.calls[1]![1]!.body).toEqual(JSON.stringify([draft.receipt]));
  expect(await refreshFeedback(false)).toEqual([]);
  expect(send).toHaveBeenCalledTimes(3);
  send.mockResolvedValueOnce(Response.json([{ id: 7, status: 'processing' }]));
  await refreshFeedback(true);
  expect(feedbackHistory()[0]?.status).toBe('processing');
});

it('限流不重发，也不把未送达的反馈写进历史', async () => {
  send.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { 'Retry-After': '120' } }),
  );
  await expect(submitFeedback(draft)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(feedbackHistory()).toEqual([]);
});

it('分批刷新失败时不消耗已处理通知', async () => {
  const insert = database.prepare(
    "INSERT INTO feedback_history (id, receipt, type, content, created_at) VALUES (?, ?, 'bug', '反馈', 0)",
  );
  for (let id = 1; id <= 51; id++) insert.run(id, crypto.randomUUID());
  const first = [{ id: 1, status: 'resolved' }];
  send.mockResolvedValueOnce(Response.json(first)).mockRejectedValueOnce(new Error('offline'));
  await expect(refreshFeedback(false)).rejects.toThrow();
  expect(feedbackHistory().every((item) => item.status === 'pending')).toBe(true);
  send.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json([]));
  expect(await refreshFeedback(false)).toEqual([1]);
});
